import { takeBond } from '../memory/bond-lines.js';
import { bondChatPrompt } from './bond/chat-prompt.js';
import { bondReason, bondText, knownMessage } from './bond/state.js';
// 手机聊天节奏器（cadence）的依赖装配：怎么拼请求（读正文 / 钟 / 天气 / 纪念日）、怎么落气泡与约定候选。
// 请求构建严格按联系人所属正文（homeChat）取世界模式与楼层，跨卡时绝不拿当前聊天的楼层冒充对方。
import { memoryWork, notesOn, putNote, recentQuery } from '../memory/notebook.js';
import { recallNotes, saveEmbeddings } from '../memory/notebook-vector.js';
import { createCadence } from '../transport/cadence.js';
import { chatStickers } from '../stickers/sent.js';
import { withTranslations } from '../memory/translation.js';
import { matchQuote } from '../memory/message-format.js';
import { settlePayment } from '../memory/rich-message.js';
import { choicesFor, resolveChoice, chosenFace } from './avatar/choices.js';
import { myNet } from './net-name.js';
import { hangOwn, myPat, ownPrompt, takeOwn } from './own/state.js';
import { parseReply } from '../memory/line-protocol.js';
import { dropEchoes } from '../memory/echo-lines.js';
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
import { turnImages } from '../media/turn-images.js';
import { BRAIN } from './brain.js';
import { FARMER } from './farmer.js';
import { parseGroupReply } from './floor-groups.js';
import { groupBrief, isLifeGroup } from './life-groups.js';
import { splitFeed } from '../social/feed-protocol.js';
import { stripThinking } from '../memory/line-protocol.js';
import { buildRoundRecord, keepRound } from '../memory/round-record.js';

export function createCadenceModule(ctx) {
    const { host, store, kernel, clock, bus, stickers, search, subApi, ledger, weather, getSettings, getComposedState, storyNow, offsetMinutes, maxTokens, budgetTokens } = ctx;

    // 表情生成瞬间定死 stickerId（之后调包顺序 / 随机换图都不让旧记录变图）
    const stickerFields = (name, contact, thread) => {
        const hit = chatStickers(stickers, contact, thread?.hotMessages).resolve(name);
        return { sticker: name, ...(hit ? { stickerId: hit.stickerId } : {}) };
    };

    // 主脑有自己的请求；同住的果农走普通私聊。
    const isBrainTurn = turn => turn.lifeId === BRAIN && turn.threadId === BRAIN;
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
    /** TA 改状态的几行挂到这一轮的气泡上；own 留下没处挂的，等着挂到用户那条。 */
    const withOwn = (turn, parsed, view) => !parsed.own ? parsed
        : { ...parsed, own: hangOwn(parsed.bubbles, takeOwn(parsed.own, view.contacts, turn.threadId, clock.now())) };
    /** 和近聊里 TA 说过的长句一字不差的去掉；这一轮自己已经冒出来的不拿来比。 */
    const noEcho = (turn, parsed, thread) => ({ ...parsed, bubbles: dropEchoes(parsed.bubbles, (thread?.hotMessages ?? []).filter(m => m.from === 'me' || m.turnId !== turn.turnId), turn.userMsgIds) });
    const bilingual = (contact, parsed) => contact?.bilingual ? withTranslations(parsed) : parsed;
    const ownChanged = changes => { for (const { id } of changes) bus.emit('contact:changed', { contactId: id }); };

    return createCadence({
        kernel, subApi, getSettings, events: bus,
        deps: {
            getChatId: () => host.getChatId(),
            getSaveId: homeOf,
            getLifeId: store.getLifeId,
            inSave,
            bindTurn: turn => patchMessages(turn, (m, thread) => {
                m.turnId = turn.turnId;
                delete m.own;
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
                    if (stateName === 'sent' && turn.peekNotice) { ctx.peek.consumeNotice(p.contacts[turn.threadId], turn.peekNotice); ctx.eavesdrop?.asked(p, turn.peekNotice); }
                    const changed = thread.hotMessages.filter(m => turn.userMsgIds.includes(m.id) && m.kind !== 'retracted');
                    for (const msg of changed) msg.deliveryState = stateName;
                    // 整条回信只有改状态：挂在引出它的那条上，删了那条就变回去
                    if (stateName === 'sent' && kernel.isEnabled() && turn.reply?.own?.length) {
                        const msg = changed.at(-1) ?? thread.hotMessages.at(-1);
                        if (msg) Object.assign(msg, { own: [...(msg.own ?? []), ...turn.reply.own], ownAt: clock.now() });
                    }
                    const retryIds = stateName === 'failed' ? changed.map(m => m.id) : [];
                    thread.pendingTurn = retryIds.length
                        ? { turnId: turn.turnId, userMsgIds: retryIds, status: 'failed', error: turn.error?.message } : null;
                });
                for (const id of turn.userMsgIds) bus.emit('message:updated', { threadId: turn.threadId, msgId: id });
                if (stateName === 'sent') {
                    ownChanged(turn.reply?.own ?? []);
                    if (turn.peekNotice?.caught) bus.emit('feats:did', { act: 'caught' });
                    if (turn.canMail && turn.reply?.letter) ctx.mail.posted();
                    if (isBrainTurn(turn)) return ctx.brain.accept(turn);
                    try { await ctx.social.accept(turn); }
                    catch (error) { ctx.logger.warn?.('[蓝图Live] 动态保存失败', error); }
                }
            },
            buildRequest: async turn => {
                const reason = bondReason(scopeOf(turn).getPhoneState()?.threads[turn.threadId]?.bond);
                if (reason) throw new Error(bondText(reason));
                await ctx.links.ready(scopeOf(turn), turn.threadId, turn.userMsgIds ?? [], turn.controller?.signal);
                if (isBrainTurn(turn)) return ctx.brain.request(turn);
                const curChatId = turn.lifeId ?? host.getChatId?.();
                const settings = getSettings();
                const view = getComposedState(curChatId, turn.lifeId ?? null, turn.threadId);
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
                const clockInfo = resolvePhoneClock({ worldMode, calendarAnchor: anchor, storyTime: story?.time ?? '', now, offsetMinutes });
                const wx = (worldMode !== 'parallel' && (settings.location?.city || contact.city))
                    ? await weather.getDualWeather({ contact, world, story, storyOnly: true })
                    : { summary: '' };
                const anniversaries = worldMode === 'story_attached' ? [] : upcomingAnniversaries(view.anniversaries, clockInfo.dateStr, 7);
                // 「逛」：真实网页的候选
                turn.allowSearch = !group && searchAllowed({ settings, contact });
                turn.feedCandidates = [];
                if (turn.allowSearch) {
                    const hot = (view.threads[turn.threadId]?.hotMessages ?? []).filter(knownMessage);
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
                turn.canMail = !group && turn.threadId !== FARMER && turn.lifeId != null && ctx.mail.canPost(scopeOf(turn).getPhoneState(), turn.threadId);
                const buildPrompt = () => {
                    turn.bondChat = bondChatPrompt(settings, contact, scopeOf(turn).getPhoneState()?.threads[turn.threadId]?.bond);
                    const me = ctx.me(turn.lifeId ?? null);
                    if (!inSave(turn)) throw new Error('存档已切换');
                    const fresh = { ...getComposedState(curChatId, turn.lifeId ?? null, turn.threadId), worldMode };
                    const eff = (!inHome && rows.length === 0)
                        ? fresh : effectiveState(fresh, rows, { currentChatId: homeId });
                    const brief = group && groupBrief(eff.groups[turn.threadId], eff, settings, me.name || '用户');
                    if (brief) eff.contacts[turn.threadId] = brief.contact;
                    const notice = group ? { text: '' } : ctx.eavesdrop?.withAsk(ctx.peek.readNotice(eff.contacts[turn.threadId]), scopeOf(turn).getPhoneState(), turn.threadId) ?? ctx.peek.readNotice(eff.contacts[turn.threadId]);
                    if (recallIds && query !== recentQuery(eff.threads[turn.threadId], turn.userMsgIds)) {
                        recallIds = undefined;
                        turn.recallTrace = { layer: 'local', attempts: ['local'], hits: [] };
                    }
                    turn.avatarChoices = choicesFor(fresh, turn.threadId, clock.now());
                    const own = ownPrompt(settings, fresh.contacts, group?.participantIds ?? [turn.threadId], clock.now(), group?.withUser === false ? null : { user: fresh.user, name: me.name }, eff.threads[turn.threadId]?.hotMessages);
                    const prompt = buildChatMessages({
                        can: own.can, avatarChoices: turn.avatarChoices,
                        feedRound, storyOpening: turn.storyOpening, tavernPersona: me.tavernPersona,
                        // 等待向量或识图时可能发生撤回，旧命中作废，按新窗口本地重排。
                        recallIds, recallTrace: turn.recallTrace,
                        peekNotice: notice.text,
                        settings, chatState: eff, contactId: turn.threadId, userBatchIds: turn.userMsgIds,
                        story, now, stickers: chatStickers(stickers, contact, eff.threads[turn.threadId]?.hotMessages).sample(),
                        userName: me.name,
                        budget: budgetTokens,
                        clockInfo,
                        weatherSummary: wx.summary,
                        anniversaries,
                        poked: !!turn.poked,
                        cadenceMode: settings.rules.replyCadence,
                        allowSearch: turn.allowSearch,
                        feedCandidates: turn.feedCandidates,
                        bondChat: turn.bondChat, canMail: turn.canMail, nowNote: [own.note, ...(!group && turn.lifeId != null ? [ctx.mail, ctx.diary].map(m => m.note(scopeOf(turn).getPhoneState(), turn.threadId)) : [])].filter(Boolean).join('\n'),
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
                const prepareMessages = turnImages({
                    ctx, threadId: turn.threadId, build: buildPrompt, include: markIncluded, alive: () => inSave(turn),
                    captioned: ids => getComposedState(curChatId, turn.lifeId ?? null, turn.threadId).threads[turn.threadId]?.hotMessages
                        .filter(msg => ids.has(msg.id) && msg.vision?.caption).length ?? 0,
                    onTokens({ tokens, wireBytes }) {
                        Object.assign(turn.promptMeta, { imageTokens: tokens, imageWireBytes: wireBytes });
                        turn.promptMeta.bodyTokens += tokens;
                        turn.promptMeta.tokens += tokens;
                    },
                });
                return { prepareMessages, maxTokens };
            },
            parseReply: (text, turn) => {
                const known = (state, contact) => chatStickers(stickers, contact, state.threads[turn.threadId]?.hotMessages).knownNames();
                if (isBrainTurn(turn)) {
                    const brain = getComposedState(turn.chatId, BRAIN), contact = brain.contacts[BRAIN];
                    return withOwn(turn, noEcho(turn, bilingual(contact, ctx.brain.parse(text, { speaker: contact?.name, stickers: known(brain, contact), innerVoice: turn.promptMeta?.innerVoiceRuleTokens > 0 }, turn)), brain.threads[BRAIN]), { contacts: { [BRAIN]: contact } });
                }
                const view = getComposedState(turn.chatId, turn.lifeId ?? null, turn.threadId);
                const contact = view.contacts[turn.threadId] ?? null;
                if (isLifeGroup(contact)) return withOwn(turn, noEcho(turn, parseGroupReply(splitFeed(stripThinking(text)).text, view.groups[turn.threadId], view.contacts, known(view, contact), [turn.promptMeta?.userLabel, myNet(view)]), view.threads[turn.threadId]), view);
                const bond = turn.bondChat ? takeBond(text, { kinds: ['delete', 'block'] }) : { text, act: null };
                const bondAct = ['delete', 'block'].includes(bond.act?.kind) ? bond.act : null;
                return { ...withOwn(turn, noEcho(turn, bilingual(contact, parseReply(bond.text, { speaker: contact?.name, stickers: known(view, contact),
                    innerVoice: turn.promptMeta?.innerVoiceRuleTokens > 0 })), view.threads[turn.threadId]), view), bondAct, cleanText: bond.text };
            },
            afterBubbles: async turn => {
                const act = turn.reply.bondAct;
                if (!act || !kernel.isEnabled() || store.getLifeId() !== (turn.lifeId ?? null)
                    || bondReason(scopeOf(turn).getPhoneState()?.threads[turn.threadId]?.bond)) return;
                await ctx.bond.applyTheirs(turn.threadId, {
                    theirs: act.kind === 'delete' ? 'deleted' : 'blocked',
                    until: act.hours ? clock.now() + act.hours * 3600000 : 0,
                });
            },
            addBubble: async (turn, rawBubble, index) => {
                // 真实分享：本轮允许才发；转发只认本轮给出的编号，一轮最多一条；找不到一律静默，不影响文字回复
                const { changes, ...plain } = rawBubble;
                let bubble = plain;
                const who = bubble.from || turn.threadId;
                const pick = bubble.kind === 'avatarChoice' && turn.avatarChoices?.pick(who, bubble.choice);
                if (bubble.kind === 'avatarChoice') {
                    if (!pick || !inSave(turn) || turn.changedFaces?.has(who)) return;
                    const view = getComposedState(host.getChatId?.(), turn.lifeId ?? null, turn.threadId);
                    bubble = await resolveChoice(ctx, view, who, pick, view.threads[turn.threadId].hotMessages);
                    if (!bubble) return;
                }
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
                const curWorld = curChatId != null ? getComposedState(curChatId, turn.lifeId ?? null, turn.threadId).worldMode : 'story_attached';
                const fallbackStory = curWorld === 'story_attached' ? storyNow().time : '';
                const retractAt = bubble.kind === 'retract' ? now + ctx.retractions.delay() : null;
                let added = null;
                await scopeOf(turn).mutatePhone(state => {
                    const thread = state.threads[turn.threadId];
                    if (!thread || bondReason(thread.bond) || thread.hotMessages.some(m => m.turnId === turn.turnId && m.bubbleIndex === index && m.from !== 'me')) return;
                    const stamp = turn.storyTime !== undefined ? turn.storyTime : (isContactHomeChat(state.contacts[turn.threadId], curChatId) ? fallbackStory : '');
                    if (pick && (!kernel.isEnabled() || !chosenFace(getComposedState(curChatId, turn.lifeId ?? null, turn.threadId), who, pick, now, thread.hotMessages, bubble.avatar))) return;
                    let payload = bubble;
                    if (bubble.kind === 'receipt') payload = settlePayment(thread.hotMessages.filter(knownMessage), bubble.action);
                    if (retractAt != null) payload = { kind: 'retracted', retracted: { by: turn.threadId, at: retractAt, text: bubble.text, seenByUser: false } };
                    if (bubble.quoteKeyword) {
                        const quoteId = matchQuote(thread.hotMessages.filter(knownMessage), bubble.quoteKeyword);
                        payload = { kind: 'text', text: bubble.text, ...(bubble.translation && { translation: bubble.translation }), ...(quoteId ? { quoteId } : {}) };
                    }
                    if (!payload) return;
                    if (bubble.kind === 'poke') payload = { ...payload, ...myPat(state.user) };
                    if (thread.kind === 'group') {
                        const { from, speaker } = rawBubble;
                        payload = { ...payload, from, speaker, visibility: 'group', threadName: thread.name };
                        if (payload.retracted) payload.retracted.by = from;
                        if (bubble.kind === 'receipt') payload.text = `${speaker}已${bubble.action}`;
                    }
                    added = {
                        id: makeId('msg', now), turnId: turn.turnId, bubbleIndex: index, from: turn.threadId, visibility: 'private', ...payload,
                        ...(bubble.kind === 'sticker' && !bubble.words ? stickerFields(bubble.sticker, state.contacts[turn.threadId], thread) : {}),
                        ...(rawBubble.innerVoice ? { innerVoice: rawBubble.innerVoice } : {}), ...(changes && { own: changes }),
                        createdAt: now, displayTime: clockText(now), deliveryState: 'sent', markedForStory: false, origin: 'live',
                        ...(stamp ? { storyTime: stamp } : {}),
                    };
                    thread.hotMessages.push(added);
                    thread.unreadCount++;
                });
                if (added && pick) {
                    (turn.changedFaces ??= new Set()).add(who);
                    bus.emit('contact:changed', { contactId: who, avatar: true });
                }
                if (added && changes) ownChanged(changes);
                if (added && retractAt != null) ctx.retractions.show(turn.threadId, added.id, retractAt);
                if (added?.targetId) bus.emit('message:updated', { threadId: turn.threadId, msgId: added.targetId });
                if (added) bus.emit('message:added', { threadId: turn.threadId, msgId: added.id });
            },
            addCandidates: async (turn, candidates) => ledger.addCandidates(turn.threadId, candidates, { sourceMsgId: turn.userMsgIds[turn.userMsgIds.length - 1] ?? '', storyTime: turn.storyTime ?? '', scope: scopeOf(turn) }),
        },
    });
}
