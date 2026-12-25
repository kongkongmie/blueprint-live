// 手机聊天节奏器（cadence）的依赖装配：怎么拼请求（读正文 / 钟 / 天气 / 纪念日）、怎么落气泡与约定候选。
// 请求构建严格按联系人所属正文（homeChat）取世界模式与楼层，跨卡时绝不拿当前聊天的楼层冒充对方。
import { memoryWork, notesOn, putNote, recentQuery } from '../memory/notebook.js';
import { recallNotes, saveEmbeddings } from '../memory/notebook-vector.js';
import { createCadence } from '../transport/cadence.js';
import { matchQuote } from '../memory/message-format.js';
import { settlePayment } from '../memory/rich-message.js';
import { parseReply } from '../memory/line-protocol.js';
import { buildChatMessages } from '../memory/prompt-builder.js';
import { clockText } from '../memory/relative-time.js';
import { resolvePhoneClock, upcomingAnniversaries } from '../realtime/clocks.js';
import { makeId } from '../storage/schema.js';
import { effectiveState } from './story-guard.js';
import { isContactHomeChat } from './state-view.js';
import { readStoryContext } from '../memory/context-reader.js';
import { readStoryForContact, resolveContactWorld } from './contact-world.js';
import { safeHttpUrl } from '../media/sanitize.js';
import { searchAllowed, siteInfo } from '../media/search.js';
import { buildWebShare } from '../memory/share-protocol.js';
import { attachModelImages, loadModelImages } from '../media/model-image.js';
import { BRAIN } from './brain.js';
import { parseGroupReply } from './floor-groups.js';
import { groupBrief, isLifeGroup } from './life-groups.js';
import { splitFeed } from '../social/feed-protocol.js';
import { stripThinking } from '../memory/line-protocol.js';
import { buildRoundRecord, keepRound } from '../memory/round-record.js';

export function createCadenceModule(ctx) {
    const { host, store, kernel, clock, bus, stickers, search, subApi, ledger, weather, getSettings, getComposedState, storyNow, offsetMinutes, maxTokens, budgetTokens } = ctx;

    // 表情生成瞬间定死 stickerId（之后调包顺序 / 随机换图都不让旧记录变图）
    const stickerFields = (name, contact) => {
        const hit = stickers.resolve(name, contact ?? null);
        return { sticker: name, ...(hit ? { stickerId: hit.stickerId } : {}) };
    };

    const homeOf = id => store.getPhoneState().contacts[id]?.homeChat?.chatId;
    const scopeOf = turn => store.scoped(turn.lifeId ?? null);
    const inSave = turn => !turn.detached && (turn.lifeId != null
        ? !!scopeOf(turn).getPhoneState()?.threads[turn.threadId]
        : store.getLifeId() == null && homeOf(turn.threadId) === turn.saveId);
    const patchMessages = (turn, fn) => scopeOf(turn).mutatePhone(state => {
        const thread = state.threads[turn.threadId];
        if (!thread) return;
        for (const m of thread.hotMessages) if (turn.userMsgIds.includes(m.id)) fn(m, thread);
        return thread;
    });

    return createCadence({
        kernel, subApi, getSettings, events: bus,
        deps: {
            getChatId: () => host.getChatId(),
            getSaveId: homeOf,
            getLifeId: store.getLifeId,
            inSave,
            bindTurn: turn => patchMessages(turn, (m, thread) => {
                m.turnId = turn.turnId;
                thread.pendingTurn = { turnId: turn.turnId, userMsgIds: [...turn.userMsgIds], status: 'sending' };
            }),
            markUser: async (turn, stateName) => {
                if (!inSave(turn)) return;
                await scopeOf(turn).mutatePhone(p => {
                    const thread = p.threads[turn.threadId];
                    if (!thread || !inSave(turn)) return;
                    if (stateName === 'sent') keepRound(thread, buildRoundRecord({ id: turn.turnId, at: clock.now(), meta: turn.promptMeta,
                        notebook: thread.notebook, usage: turn.reply?.usage, reply: turn.reply?.text }));
                    if (kernel.isEnabled() && stateName === 'sent' && thread.kind !== 'group') {
                        if (turn.recallTrace || thread.recalled) {
                            thread.recalled = turn.promptMeta?.recallIds ?? [];
                            thread.recallTrace = turn.recallTrace;
                            saveEmbeddings(thread, turn.embeddingUpdates, getSettings().notebook);
                            turn.embeddingUpdates = null;
                        }
                        if (notesOn(thread) && turn.promptMeta?.blocks.some(b => b.id === 'notebook_rules' && !b.empty)) {
                            const source = turn.userMsgIds.at(-1) || 'story';
                            for (const note of turn.reply?.notes ?? []) putNote(thread, note, source, clock.now());
                        }
                    }
                    if (stateName === 'sent' && turn.storyOpening) {
                        const opening = p.contacts[turn.threadId]?.storyOpening;
                        if (opening?.text === turn.storyOpening) opening.phoneUsed = true;
                    }
                    if (stateName === 'sent' && turn.canMail && turn.reply?.letter) ctx.mail.post(p, turn.threadId, turn.reply.letter);
                    if (stateName === 'sent' && turn.peekNotice) ctx.peek.consumeNotice(p.contacts[turn.threadId], turn.peekNotice);
                    const changed = thread.hotMessages.filter(m => turn.userMsgIds.includes(m.id) && m.kind !== 'retracted');
                    for (const msg of changed) msg.deliveryState = stateName;
                    const retryIds = stateName === 'failed' ? changed.map(m => m.id) : [];
                    thread.pendingTurn = retryIds.length
                        ? { turnId: turn.turnId, userMsgIds: retryIds, status: 'failed', error: turn.error?.message } : null;
                });
                for (const id of turn.userMsgIds) bus.emit('message:updated', { threadId: turn.threadId, msgId: id });
                if (stateName === 'sent') {
                    if (turn.peekNotice?.ids.length) bus.emit('feats:did', { act: 'caught' });
                    if (turn.canMail && turn.reply?.letter) ctx.mail.posted();
                    if (turn.lifeId === BRAIN) return ctx.brain.accept(turn);
                    try { await ctx.social.accept(turn); }
                    catch (error) { ctx.logger.warn?.('[蓝图Live] 动态保存失败', error); }
                }
            },
            buildRequest: async turn => {
                if (turn.lifeId === BRAIN) return ctx.brain.request(turn);
                const curChatId = turn.lifeId ?? host.getChatId?.();
                const settings = getSettings();
                const view = getComposedState(curChatId, turn.lifeId ?? null);
                const contact = view.contacts[turn.threadId];
                if (!contact) throw new Error(`找不到联系人 ${turn.threadId}`);
                const group = isLifeGroup(contact) ? view.groups[turn.threadId] : null;
                turn.storyOpening = turn.lifeId != null && !contact.storyOpening?.phoneUsed ? contact.storyOpening?.text : '';
                const { rows, story, inHome } = turn.lifeId != null ? { rows: [], story: readStoryContext([]), inHome: false }
                    : await readStoryForContact(host, contact, settings.rules.storyHistory);
                const homeId = contact.homeChat?.chatId ?? curChatId;
                const world = resolveContactWorld(contact, view, curChatId, scopeOf(turn).getPhoneState());
                const worldMode = world.worldMode;
                const anchor = world.calendarAnchor;
                const now = clock.now();
                const tz = settings.location?.timezone || 'Asia/Shanghai';
                const clockInfo = resolvePhoneClock({ worldMode, calendarAnchor: anchor, storyTime: story?.time ?? '', now, timezone: tz, offsetMinutes });
                const wx = (worldMode !== 'parallel' && (settings.location?.city || contact.city))
                    ? await weather.getDualWeather({ contact, world, story, storyOnly: true })
                    : { summary: '' };
                const anniversaries = worldMode === 'story_attached' ? [] : upcomingAnniversaries(view.anniversaries, clockInfo.dateStr, 7);
                // 「逛」：真实网页的候选
                turn.allowSearch = !group && searchAllowed({ settings, contact });
                turn.feedCandidates = [];
                if (turn.allowSearch) {
                    const hot = view.threads[turn.threadId]?.hotMessages ?? [];
                    const batch = hot.filter(m => turn.userMsgIds.includes(m.id));
                    const recent = hot.filter(m => !turn.userMsgIds.includes(m.id)).slice(-4);
                    const text = [...recent, ...batch].filter(m => m.kind !== 'retracted').map(m => m.text ?? '').join(' ');
                    turn.feedCandidates = await search.candidatesFor({ text, persona: `${contact.personaCard ?? ''} ${contact.chatVoice ?? ''}`, signal: turn.controller?.signal });
                }
                let feedRound = 0;
                if (!group) try { feedRound = await ctx.social.round(turn, settings, view); }
                catch (error) { ctx.logger.warn?.('[蓝图Live] 动态计数失败，本轮跳过', error); }
                await store.flushPhone();
                turn.storyTime = worldMode === 'story_attached' ? story.time : '';
                const t = scopeOf(turn).getPhoneState()?.threads[turn.threadId];
                let recallIds, query;
                turn.recallTrace = null;
                if (t?.kind !== 'group' && t?.notebook?.some(n => !n.deleted) && settings.prompts.layouts.dm.some(b => b.id === 'notebook_recall' && b.enabled)) {
                    if (!inSave(turn)) throw Error('存档已切换');
                    query = recentQuery(t, turn.userMsgIds);
                    turn.recallTrace = {};
                    turn.embeddingUpdates = [];
                    const hits = await memoryWork(bus, 'recall', () => recallNotes({ kernel, host, contactId: turn.threadId,
                        fetchImpl: ctx.fetchImpl, trace: turn.recallTrace, updates: turn.embeddingUpdates, now, options: settings.notebook,
                        saveId: turn.saveId, notes: t.notebook, query, signal: turn.controller.signal }));
                    recallIds = hits.map(n => n.id);
                }
                turn.canMail = !group && turn.lifeId != null && ctx.mail.canPost(scopeOf(turn).getPhoneState(), turn.threadId);
                const buildPrompt = () => {
                    const me = ctx.me(turn.lifeId ?? null);
                    if (!inSave(turn)) throw new Error('存档已切换');
                    const fresh = { ...getComposedState(curChatId, turn.lifeId ?? null), worldMode };
                    const eff = (!inHome && rows.length === 0)
                        ? fresh : effectiveState(fresh, rows, { currentChatId: homeId });
                    const brief = group && groupBrief(eff.groups[turn.threadId], eff, settings, me.name || '用户');
                    if (brief) eff.contacts[turn.threadId] = brief.contact;
                    const notice = group ? { text: '' } : ctx.peek.readNotice(eff.contacts[turn.threadId]);
                    if (recallIds && query !== recentQuery(eff.threads[turn.threadId], turn.userMsgIds)) {
                        recallIds = undefined;
                        turn.recallTrace = { layer: 'local', attempts: ['local'], hits: [] };
                    }
                    const prompt = buildChatMessages({
                        feedRound, storyOpening: turn.storyOpening, tavernPersona: me.tavernPersona,
                        // 等待向量或识图时可能发生撤回，旧命中作废，按新窗口本地重排。
                        recallIds, recallTrace: turn.recallTrace,
                        peekNotice: notice.text,
                        settings, chatState: eff, contactId: turn.threadId, userBatchIds: turn.userMsgIds,
                        story, now, stickers: stickers.sample(contact),
                        userName: me.name,
                        budget: budgetTokens,
                        clockInfo,
                        weatherSummary: wx.summary,
                        anniversaries,
                        poked: !!turn.poked,
                        cadenceMode: settings.rules.replyCadence,
                        allowSearch: turn.allowSearch,
                        feedCandidates: turn.feedCandidates,
                        canMail: turn.canMail, mailNote: !group && turn.lifeId != null ? [ctx.mail, ctx.diary].map(m => m.note(scopeOf(turn).getPhoneState(), turn.threadId)).filter(Boolean).join('\n') : '',
                        ...(brief && { groupTask: brief.task }),
                    });
                    turn.promptMeta = prompt.meta;
                    turn.peekNotice = prompt.meta.blocks.some(block => block.id === 'peek_notice' && !block.empty) ? notice : null;
                    return prompt;
                };
                const markIncluded = (prompt, signal) => {
                    const ids = new Set(prompt.includedUserMsgIds);
                    const pending = new Set(prompt.imageCandidates.map(m => m.id));
                    if (ids.size) {
                        const saved = scopeOf(turn).mutatePhone(p => {
                            signal?.throwIfAborted();
                            if (!inSave(turn)) throw new Error('存档已切换');
                            for (const msg of p.threads[turn.threadId]?.hotMessages ?? []) {
                                if (!ids.has(msg.id) || msg.kind === 'retracted') continue;
                                msg.seenByPeer = true;
                                if (pending.has(msg.id)) delete msg.imagePending;
                                if (turn.userMsgIds.includes(msg.id)) msg.deliveryState = 'sent';
                            }
                        }).then(() => {
                            for (const id of turn.userMsgIds) if (ids.has(id)) bus.emit('message:updated', { threadId: turn.threadId, msgId: id });
                        });
                        // 首次被请求带上前先保存消费状态，重试或重载时不会再次传图。
                        if (pending.size) return saved;
                        void saved.catch(error => kernel.logger.warn?.('[蓝图Live] 保存请求已读失败', error));
                    }
                };
                const prepareMessages = ({ signal, ensureImageRoute, imageRouteReady } = {}) => {
                    const initial = buildPrompt();
                    if (!initial.imageCandidates.length) {
                        markIncluded(initial, signal);
                        return initial.messages;
                    }
                    return (async () => {
                        const imageSettings = getSettings().api.modelImages;
                        const supported = imageSettings.enabled && await ensureImageRoute();
                        const loaded = imageSettings.enabled && supported
                            ? await loadModelImages(initial.imageCandidates, imageSettings, host.readModelImage?.bind(host), signal)
                            : null;
                        const captioning = !supported && ctx.vision.enabled();
                        if (captioning) {
                            await Promise.all(initial.imageCandidates.slice(0, imageSettings.maxCount)
                                .map(msg => ctx.vision.describe(turn.threadId, msg.id, signal)));
                        }
                        // 等待读图期间可能发生撤回，重新按当前可见内容组装。
                        signal?.throwIfAborted();
                        const prompt = loaded || captioning ? buildPrompt() : initial;
                        await markIncluded(prompt, signal);
                        signal?.throwIfAborted();
                        if (!inSave(turn)) throw new Error('存档已切换');
                        if (!prompt.imageCandidates.length || !imageSettings.enabled || !getSettings().api.modelImages.enabled) return prompt.messages;
                        if (!loaded || !imageRouteReady?.()) {
                            const captions = prompt.imageCandidates.filter(m => m.vision?.caption).length;
                            return { messages: prompt.messages, imageStats: { unsupported: prompt.imageCandidates.length - captions, captions } };
                        }
                        const available = prompt.meta.hardCapped ? Math.max(0, prompt.meta.budget - prompt.meta.bodyTokens) : Infinity;
                        const result = attachModelImages(prompt, prompt.imageCandidates, loaded, available);
                        turn.promptMeta.imageTokens = result.imageStats.tokens;
                        turn.promptMeta.imageWireBytes = result.imageStats.wireBytes;
                        turn.promptMeta.bodyTokens += result.imageStats.tokens;
                        turn.promptMeta.tokens += result.imageStats.tokens;
                        return {
                            ...result, plainMessages: prompt.messages,
                            async onImageRejected(signal) {
                                if (ctx.vision.enabled()) {
                                    await Promise.all(prompt.imageCandidates.slice(0, imageSettings.maxCount)
                                        .map(msg => ctx.vision.describe(turn.threadId, msg.id, signal)));
                                }
                                signal.throwIfAborted();
                                const fallback = buildPrompt();
                                const ids = new Set(prompt.imageCandidates.map(msg => msg.id));
                                const captions = getComposedState(curChatId, turn.lifeId ?? null).threads[turn.threadId]?.hotMessages
                                    .filter(msg => ids.has(msg.id) && msg.vision?.caption).length ?? 0;
                                return { messages: fallback.messages, imageStats: { captions } };
                            },
                        };
                    })();
                };
                return { prepareMessages, maxTokens };
            },
            parseReply: (text, turn) => {
                if (turn.lifeId === BRAIN) {
                    const contact = getComposedState(turn.chatId, BRAIN).contacts[BRAIN];
                    return ctx.brain.parse(text, { speaker: contact?.name, stickers: stickers.knownNames(contact ?? null), innerVoice: turn.promptMeta?.innerVoiceRuleTokens > 0 }, turn);
                }
                const view = getComposedState(turn.chatId, turn.lifeId ?? null);
                const contact = view.contacts[turn.threadId] ?? null;
                if (isLifeGroup(contact)) return parseGroupReply(splitFeed(stripThinking(text)).text, view.groups[turn.threadId], view.contacts, stickers.knownNames(null), turn.promptMeta?.userLabel);
                return parseReply(text, { speaker: contact?.name, stickers: stickers.knownNames(contact), innerVoice: turn.promptMeta?.innerVoiceRuleTokens > 0 });
            },
            addBubble: async (turn, rawBubble, index) => {
                // 真实分享：本轮允许才发；转发只认本轮给出的编号，一轮最多一条；找不到一律静默，不影响文字回复
                let bubble = rawBubble;
                if (bubble.kind === 'forward') {
                    if (!turn.allowSearch || turn.forwarded) return;
                    const hit = (turn.feedCandidates ?? []).find(c => c.ref === bubble.ref);
                    const url = hit ? safeHttpUrl(hit.url) : '';
                    if (!url) return;
                    turn.forwarded = true;
                    bubble = { kind: 'share', share: buildWebShare(siteInfo(url), hit, url) };
                    await search.markShared(url);
                }
                const now = clock.now();
                const curChatId = turn.lifeId ?? host.getChatId?.();
                if (!inSave(turn)) return;
                const curWorld = curChatId != null ? getComposedState(curChatId, turn.lifeId ?? null).worldMode : 'story_attached';
                const fallbackStory = curWorld === 'story_attached' ? storyNow().time : '';
                const retractAt = bubble.kind === 'retract' ? now + ctx.retractions.delay() : null;
                let added = null;
                await scopeOf(turn).mutatePhone(state => {
                    const thread = state.threads[turn.threadId];
                    if (!thread || thread.hotMessages.some(m => m.turnId === turn.turnId && m.bubbleIndex === index && m.from !== 'me')) return;
                    const stamp = turn.storyTime !== undefined ? turn.storyTime : (isContactHomeChat(state.contacts[turn.threadId], curChatId) ? fallbackStory : '');
                    let payload = bubble;
                    if (bubble.kind === 'receipt') payload = settlePayment(thread.hotMessages, bubble.action);
                    if (retractAt != null) payload = { kind: 'retracted', retracted: { by: turn.threadId, at: retractAt, text: bubble.text, seenByUser: false } };
                    if (bubble.quoteKeyword) {
                        const quoteId = matchQuote(thread.hotMessages, bubble.quoteKeyword);
                        payload = { kind: 'text', text: bubble.text, ...(quoteId ? { quoteId } : {}) };
                    }
                    if (!payload) return;
                    if (thread.kind === 'group') {
                        const { from, speaker } = rawBubble;
                        payload = { ...payload, from, speaker, visibility: 'group', threadName: thread.name };
                        if (payload.retracted) payload.retracted.by = from;
                        if (bubble.kind === 'receipt') payload.text = `${speaker}已${bubble.action}`;
                    }
                    added = {
                        id: makeId('msg', now), turnId: turn.turnId, bubbleIndex: index, from: turn.threadId, visibility: 'private', ...payload,
                        ...(bubble.kind === 'sticker' ? stickerFields(bubble.sticker, state.contacts[turn.threadId]) : {}),
                        ...(rawBubble.innerVoice ? { innerVoice: rawBubble.innerVoice } : {}),
                        createdAt: now, displayTime: clockText(now), deliveryState: 'sent', markedForStory: false, origin: 'live',
                        ...(stamp ? { storyTime: stamp } : {}),
                    };
                    thread.hotMessages.push(added);
                    thread.unreadCount++;
                });
                if (added && retractAt != null) ctx.retractions.show(turn.threadId, added.id, retractAt);
                if (added?.targetId) bus.emit('message:updated', { threadId: turn.threadId, msgId: added.targetId });
                if (added) bus.emit('message:added', { threadId: turn.threadId, msgId: added.id });
            },
            addCandidates: async (turn, candidates) => ledger.addCandidates(turn.threadId, candidates, { sourceMsgId: turn.userMsgIds[turn.userMsgIds.length - 1] ?? '', storyTime: turn.storyTime ?? '', scope: scopeOf(turn) }),
        },
    });
}
