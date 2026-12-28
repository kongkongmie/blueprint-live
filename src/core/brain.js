import { choicesFor, chosenFace, resolveChoice } from './avatar/choices.js';
import { setFace, replayFaces } from './avatar/state.js';
import { ownPrompt } from './own/state.js';
import { turnImages } from '../media/turn-images.js';
import { sameChat } from './life-meet/meet-shared.js';
import { searchAllowed } from '../media/search.js';
import { feedBlock } from '../memory/prompt-builder.js';
import brainTemplates from '../../prompts/modules/brain.js';
import { createContact, createDefaultChatState, createDefaultPhoneState, createThread, makeId } from '../storage/schema.js';
import { plannedPayload, parseReply, stripThinking } from '../memory/line-protocol.js';
import { unfoldBlocks } from '../memory/reply-blocks.js';
import { isBlankNote } from '../memory/output-protocol.js';
import { messageLine } from '../memory/message-format.js';
import { categories, knownText, noteLines, notesOn, rankNotes, recentQuery } from '../memory/notebook.js';
import { labeled, promptAmount, promptLabel, resolvePrompt } from '../memory/prompts.js';
import { assembleRequest } from '../memory/request.js';
import { fillNames } from '../memory/macros.js';
import { resolvePhoneClock } from '../realtime/clocks.js';
import { LiveError } from './errors.js';
import { createBrainKnowledge } from './brain-knowledge.js';
import { safeImageSrc } from '../media/sanitize.js';
import { realName } from './identity.js';
import { translated } from '../memory/translation.js';
import { chatStickers } from '../stickers/sent.js';
import { readFullStory } from '../memory/context-reader.js';
import { estimateTokens } from '../memory/card-cleaner.js';
import { FARMER, createFarmer, farmerMissing, seatFarmer } from './farmer.js';

export const BRAIN = 'brain';
export function brainUserSpoke(phone) {
    delete phone.later;
    phone.userRevision = (phone.userRevision ?? 0) + 1;
}
const DAY = 86400000;
const personas = Object.entries(brainTemplates.templates)
    .filter(([id]) => id.startsWith('brain_persona_'))
    .map(([id, template]) => ({ id, name: template.persona, credit: template.credit }));
const defaults = { persona: 'brain_persona_yuansheng', later: true, feats: true, archives: false, morning: false, personality: '', voice: '', amount: 'more' };
function realTime(now, settings, offsetMinutes) {
    const z = resolvePhoneClock({ worldMode: 'parallel', now, offsetMinutes });
    return { ...z, date: z.dateStr, offset: z.offsetMinutes };
}

export function brainReply(raw, options, now, zone) {
    let later;
    const combined = unfoldBlocks(stripThinking(raw), options);
    const clean = combined.replace(/^[\t ]*消息[\t ]+([^｜|\r\n]+)[｜|]([^\r\n]*)(?:\r?\n换头像[:：]([^\r\n]+))?$/gm, (_, time, text, choice) => {
        const match = /^(\d{1,2})[:：](\d{2})$/.exec(time.trim());
        if (!later && match && +match[1] < 24 && +match[2] < 60 && text.trim() && !isBlankNote(text)) {
            const local = new Date(now + zone.offset * 60000);
            local.setUTCHours(+match[1], +match[2], 0, 0);
            let at = local.getTime() - zone.offset * 60000;
            if (at <= now) at += DAY;
            later = { at, text: text.trim(), ...(choice && { choice: choice.trim() }) };
        }
        return '';
    });
    return { ...parseReply(clean, options), later };
}

export function createBrain(ctx) {
    const { store, kernel, clock, bus, getSettings, offsetMinutes, stickers, maxTokens } = ctx;
    const scope = store.scoped(BRAIN);
    const knowledge = createBrainKnowledge(ctx, () => ctx.onlineAssets?.() !== false);
    let timer, previous, back = 'list', landing = BRAIN;
    const get = () => {
        const phone = scope.getPhoneState();
        return { ...defaults, ...phone?.profile, id: BRAIN, name: phone?.contacts[BRAIN]?.name ?? '主脑',
            avatar: phone ? replayFaces({ brain: { ...phone.contacts[BRAIN] } }, phone.threads).brain.avatar ?? '' : '', unread: phone?.threads[BRAIN]?.unreadCount ?? 0,
            relation: phone?.threads[BRAIN]?.relationNow?.text ?? '', knows: phone?.threads[BRAIN]?.knowsUser?.text ?? '',
            callMe: realName(phone?.user?.displayName),
            lockedEdited: ['head_core', 'brain_identity'].some(id => resolvePrompt(id, getSettings()).text !== resolvePrompt(id).text) };
    };
    function ensure(settings) {
        const phone = settings.brain ??= createDefaultPhoneState();
        phone.offline ??= { meets: {}, dedicatedChats: {}, importedChats: {} };
        phone.chat ??= { ...createDefaultChatState(), worldMode: 'parallel' };
        phone.contacts[BRAIN] ??= createContact({ id: BRAIN, name: '主脑', isBrain: true, pinned: true, source: BRAIN, personaSource: 'phone', worldMode: 'parallel' });
        phone.threads[BRAIN] ??= createThread(BRAIN);
        seatFarmer(phone);
        return phone;
    }
    const changed = () => bus.emit('brain:changed', get());
    const farmer = createFarmer(ctx, { scope, ensure, changed });
    const unready = phone => !phone?.offline || farmerMissing(phone);
    function arm() {
        kernel.timers.clearTimeout(timer);
        timer = null;
        if (!kernel.isEnabled()) return;
        const phone = scope.getPhoneState();
        const times = [phone?.later?.at, ...(phone?.reminders ?? []).map(item => item.at)].filter(Number.isFinite);
        if (times.length) timer = kernel.timers.setTimeout(() => {
            void deliver().catch(error => ctx.logger.warn?.('[蓝图Live] 主脑提醒保存失败', error));
        }, Math.max(0, Math.min(2147483647, Math.min(...times) - clock.now())));
    }
    async function deliver() {
        if (!kernel.isEnabled() || !scope.getPhoneState()) return;
        const now = clock.now();
        const phone = scope.getPhoneState();
        if (!(phone.later?.at <= now || phone.reminders?.some(item => item.at <= now))) { arm(); return; }
        const pick = phone.later?.at <= now && phone.later.facePick;
        const face = pick && await resolveChoice(ctx, ctx.getComposedState(undefined, BRAIN), BRAIN, pick, phone.threads[BRAIN].hotMessages);
        const added = await scope.mutatePhone(p => {
            if (!kernel.isEnabled()) return [];
            const thread = p.threads[BRAIN];
            const due = (p.reminders ?? []).filter(item => item.at <= now);
            p.reminders = (p.reminders ?? []).filter(item => item.at > now);
            if (p.later?.at <= now) { due.push(p.later); delete p.later; }
            return due.sort((a, b) => a.at - b.at).flatMap(item => {
                const msg = { id: makeId('msg', item.at), from: BRAIN, ...(p.contacts[BRAIN]?.bilingual ? translated : same => same)(plannedPayload(item.text)),
                    createdAt: item.at, displayTime: realTime(item.at, getSettings(), offsetMinutes).clock,
                    deliveryState: 'sent', visibility: 'private', origin: 'live' };
                thread.hotMessages.push(msg);
                thread.unreadCount++;
                if (face && item.facePick?.name === pick.name && chosenFace(p, BRAIN, pick, now, thread.hotMessages, face.avatar)) {
                    const next = { ...msg, ...face, id: makeId('msg', now), createdAt: now };
                    delete next.text;
                    thread.hotMessages.push(next);
                    return [msg.id, next.id];
                }
                return [msg.id];
            });
        });
        for (const msgId of added ?? []) bus.emit('message:added', { threadId: BRAIN, msgId });
        arm();
    }
    const api = {
        get,
        personas: () => personas.map(item => ({ ...item })),
        async update(patch = {}) {
            kernel.guard();
            await store.mutateSettings(settings => {
                const phone = ensure(settings), contact = phone.contacts[BRAIN], thread = phone.threads[BRAIN];
                const profile = phone.profile ??= {};
                for (const key of ['personality', 'voice']) if (typeof patch[key] === 'string') profile[key] = patch[key];
                for (const key of ['archives', 'later', 'feats', 'morning']) if (typeof patch[key] === 'boolean') profile[key] = patch[key];
                if (!profile.later && profile.later !== undefined) delete phone.later;
                if (personas.some(item => item.id === patch.persona)) profile.persona = patch.persona;
                if (['less', 'normal', 'more'].includes(patch.amount)) profile.amount = patch.amount;
                if (typeof patch.name === 'string' && patch.name.trim()) contact.name = patch.name.trim();
                if (typeof patch.avatar === 'string' && patch.avatar !== get().avatar) setFace(contact, safeImageSrc(patch.avatar), clock.now());
                if (typeof patch.perspective === 'boolean') contact.perspective = patch.perspective;
                if (typeof patch.callMe === 'string') phone.user.displayName = realName(patch.callMe).slice(0, 40) || '我';
                if (typeof patch.relation === 'string') thread.relationNow = { text: patch.relation };
                if (typeof patch.knows === 'string') thread.knowsUser = { ...thread.knowsUser, text: patch.knows };
            });
            arm(); changed();
            return get();
        },
        farmer: farmer.api,
        /** 打开主脑手机后先落在谁的聊天。 */
        landing: () => landing,
        /** who：主脑，或同住的果农。 */
        async open({ from = 'list', online = () => true, who = BRAIN } = {}) {
            kernel.guard();
            if (unready(scope.getPhoneState())) await store.mutateSettings(ensure);
            await ctx.account.ensure();
            landing = who === FARMER && farmer.api.get().here ? FARMER : BRAIN;
            if (store.getLifeId() !== BRAIN) {
                previous = store.getLifeId();
                back = from;
                store.selectLife(BRAIN);
                bus.emit('context:changed', { type: 'life', lifeId: BRAIN });
                ctx.scheduler?.syncHeartbeat();
            }
            ctx.onlineAssets = online;
            void knowledge.update(false).catch(error => ctx.logger.warn?.('[蓝图Live] 主脑资料保存失败', error));
            await deliver();
            return landing;
        },
        close() {
            if (store.getLifeId() === BRAIN) {
                store.selectLife(previous ?? null);
                bus.emit('context:changed', ctx.api?.context?.get() ?? {});
                ctx.scheduler?.syncHeartbeat();
            }
            return back;
        },
        /** 破墙：把酒馆里开着的整段故事给主脑看。supported=false 说明这里没有酒馆。 */
        wall() {
            const { text, card, persona, summary, ...info } = readWall();
            return { ...info, on: scope.getPhoneState()?.wall === true };
        },
        async setWall(on) {
            kernel.guard();
            const now = readWall();
            if (on && !now.ready) throw new LiveError('rejected', now.supported ? '先在酒馆里打开一段故事，再来破墙' : '独立版没有酒馆正文，破不了墙');
            await scope.mutatePhone(phone => { phone.wall = on === true; });
            if (on) bus.emit('feats:did', { act: 'wall' });
            changed();
            return api.wall();
        },
        sayFirst() {
            kernel.guard();
            if (store.getLifeId() !== BRAIN) throw Error('请先打开主脑聊天');
            return ctx.cadence.submitBatch(BRAIN, [], { poke: true });
        },
        knowledge: { status: knowledge.status, update: knowledge.update, search: knowledge.search },
    };
    let wallMemo = {};
    /** fresh：发请求时用。等长改字、换角色卡这些看不出楼数变化，发出去的必须现读；界面显示才用记下的那份。 */
    function readWall(fresh = false) {
        const { host } = ctx;
        const supported = host.capabilities?.floor !== false;
        const privateRef = scope.getPhoneState()?.offline?.dedicatedChats?.[BRAIN];
        const chatId = supported && !sameChat(privateRef, host.getHomeChatRef?.()) ? host.getChatId?.() : null;
        const rows = chatId == null ? [] : host.getChat?.() ?? [];
        const last = rows.at(-1);
        const key = JSON.stringify([chatId, rows.length, last?.swipe_id, last?.mes?.length, host.getUserName?.()]);
        if (fresh || wallMemo.key !== key) {
            const raw = rows.length ? host.getCardRawSources?.() : null;
            const story = readFullStory(rows, { chatId, metadata: chatId == null ? null : host.getChatMetadata?.(chatId), clean: host.cleanStory });
            const card = (raw?.fields ?? []).filter(f => ['char_desc', 'char_personality', 'char_scenario'].includes(f.id)).map(f => `${f.label}：${f.content}`).join('\n');
            wallMemo = { key, value: { ...story, card, title: raw?.charName || host.getHomeChatRef?.()?.charName || '', tokens: estimateTokens(story.summary + story.text + card) } };
        }
        return { supported, ready: wallMemo.value.floors > 0, ...wallMemo.value, storyUser: supported ? realName(host.getUserName?.()) : '' };
    }
    /** 主脑是谁：认人、你们的关系、人格。聊天、早晨一页和每日一读共用。 */
    function self({ includeStoryName = false } = {}) {
        const profile = get(), thread = scope.getPhoneState().threads[BRAIN], account = ctx.account.get(), content = knownText(thread);
        const storyUser = includeStoryName && ctx.host.capabilities?.floor !== false ? realName(ctx.host.getUserName?.()) : '';
        return {
            brain_names: tpl => tpl('brain_names', { realName: profile.callMe ? `「${profile.callMe}」` : '还没告诉主脑，想知道就自然地问一次',
                storyUser: storyUser ? `「${storyUser}」` : '（没开着故事）', userId: account.id }),
            brain_owner: tpl => account.owner && tpl('brain_owner'),
            relation_now: tpl => thread.relationNow?.text && tpl('relation_now', { content: thread.relationNow.text }),
            c_knows_u: tpl => content && tpl('c_knows_u', { content }),
            brain_persona: tpl => tpl(personas.some(item => item.id === profile.persona) ? profile.persona : defaults.persona),
            brain_custom: tpl => (profile.personality || profile.voice) && tpl('brain_custom', { personality: profile.personality, voice: profile.voice }),
        };
    }
    /** 各段人生的近况，一段一行；没打开「看各段人生的近况」就是空的。 */
    const archives = () => !get().archives ? [] : Object.values(getSettings().lives ?? {}).sort((a, b) => b.createdAt - a.createdAt).slice(0, 6).map(life => {
        const names = Object.values(life.phone.contacts).map(c => c.name).join('、');
        const latest = Object.values(life.phone.threads).flatMap(t => t.softSummaries ?? []).sort((a, b) => b.createdAt - a.createdAt)[0];
        return [life.name, names, latest?.diaryText].filter(Boolean).join('｜').slice(0, 120);
    });
    /** 拼一份主脑的请求。等图期间可能有撤回或转述写进来，会再拼一次。 */
    function build(turn) {
        const settings = getSettings(), phone = scope.getPhoneState(), profile = get();
        const contact = phone.contacts[BRAIN], thread = phone.threads[BRAIN];
        const wall = phone.wall === true ? readWall(true) : null;
        const storyUser = ctx.host.capabilities?.floor === false ? '' : realName(ctx.host.getUserName?.());
        const userLabel = profile.callMe || '对方'; // 酒馆里的名字是角色的，不拿来当本名
        const now = clock.now(), zone = realTime(now, settings, offsetMinutes);
        turn.brainClock = { now, zone };
        const ids = new Set(turn.userMsgIds), hot = thread.hotMessages;
        const signal = hot.filter(msg => ids.has(msg.id) && msg.kind !== 'retracted');
        const lookup = new Map(hot.map(msg => [msg.id, msg]));
        const line = msg => messageLine(msg, contact.name, userLabel, { lookup, reply: true });
        const query = signal.filter(msg => msg.from === 'me').map(msg => msg.text).filter(Boolean).join('\n');
        const hits = knowledge.search(query);
        const notes = rankNotes(thread.notebook, recentQuery(thread, turn.userMsgIds), undefined, { now, options: settings.notebook });
        const lives = archives();
        const peekNotice = ctx.peek.readNotice(contact);
        const diary = thread.softSummaries?.slice(-5).map(sum => sum.diaryText).filter(Boolean).join('\n');
        const recent = hot.filter(msg => !ids.has(msg.id)).slice(-(settings.rules.phoneHistoryLimit ?? 50));
        const known = chatStickers(stickers, contact, hot).sample().join('、');
        const gap = recent.length ? `距上次聊天约 ${Math.max(0, Math.floor((now - (recent.at(-1)?.createdAt ?? now)) / 60000))} 分钟` : '';
        // 故事里的 {{user}} / {{char}} 是角色，先换好，免得被当成手机这头的本人和主脑。
        const inStory = text => fillNames(text, { charName: wall.title, userName: storyUser });
        const told = ctx.morning?.told(), posted = ctx.daily?.told(), won = profile.feats ? ctx.feats.untold() : [];
        turn.featIds = won.map(feat => feat.id);
        const composed = ctx.getComposedState(undefined, BRAIN);
        const own = ownPrompt(settings, composed.contacts, [BRAIN], now, undefined, hot);
        turn.avatarChoices = choicesFor(composed, BRAIN, now);
        const built = assembleRequest(settings, BRAIN, {
            avatar_rules: turn.avatarChoices.render,
            ...self({ includeStoryName: wall?.ready }),
            peek_notice: () => peekNotice.text,
            identity: tpl => [tpl('brain_identity'), farmer.note(tpl)].filter(Boolean).join('\n'),
            soft_summaries: () => labeled(settings, 'softSummaries', diary, '\n'),
            notebook_recall: tpl => notes.length && tpl('notebook_recall', { content: noteLines(notes) }),
            brain_archives: tpl => lives.length && tpl('brain_archives', { lives: lives.join('\n') }),
            brain_story: tpl => wall?.ready && tpl('brain_story', { storyName: wall.title || '未命名', floors: wall.floors, storyUser: storyUser || '用户',
                storyPersona: inStory(ctx.host.getUserPersona?.()).trim() || '（没写）', storyCard: inStory(wall.card) || '（没写）',
                storyText: inStory([wall.summary && `前情总结：\n${wall.summary}`, wall.text].filter(Boolean).join('\n\n')) }),
            brain_feats: tpl => won.length && tpl('brain_feats', { items: won.map(feat => `「${feat.name}」：${feat.how}`).join('\n') }),
            morning_told: tpl => told && tpl('morning_told', { content: told }),
            daily_told: tpl => posted && tpl('daily_told', { content: posted }),
            brain_knowledge: tpl => hits.length && tpl('brain_knowledge', { version: knowledge.status().version,
                items: hits.map(entry => `${entry.title}\n${entry.text}`).join('\n\n') }),
            now: tpl => [tpl('brain_now', { ...zone, weather: '', gap }), own.note].filter(Boolean).join('\n'),
            transcript: () => labeled(settings, 'transcript', recent.map(line).join('\n'), '\n'),
            task: tpl => tpl('brain_task', { amount: promptAmount({ ...settings, rules: { promptProfile: { amount: profile.amount } } }, 'chat'),
                knownStickers: known ? `已知表情：${known}` : '当前没有可用表情' }),
            brain_wall: tpl => wall?.ready && tpl('brain_wall', { storyUser: storyUser || '用户' }),
            inner_voice_rules: tpl => contact.perspective && tpl('chat_inner_voice_rules'),
            notebook_rules: tpl => notesOn(thread) && tpl('notebook_rules', { categories: categories.join('、') }),
            rich_rules: tpl => tpl('chat_rich_rules', { share: !!turn.allowSearch, web: turn.allowSearch && turn.feedCandidates?.length, can: own.can }),
            share_rules: tpl => turn.allowSearch && tpl('chat_share_rules', { searchLine: turn.feedCandidates?.length ? feedBlock(turn.feedCandidates, settings) : '' }),
            brain_later: tpl => profile.later && tpl('brain_later', zone),
            input: tpl => signal.length ? [promptLabel(settings, 'signalOpen'), signal.map(line).join('\n'), promptLabel(settings, 'signalClose')].filter(Boolean).join('\n')
                : turn.poked ? tpl('brain_opener') : '（请继续）',
        }, { charName: contact.name, userName: userLabel });
        const { messages, blocks, tokens, bodyTokens, headTailTokens } = built;
        const block = id => blocks.find(item => item.id === id);
        turn.peekNotice = block('peek_notice').empty ? null : peekNotice;
        turn.promptMeta = { blocks, tokens, bodyTokens, headTailTokens, innerVoiceRuleTokens: block('inner_voice_rules').tokens,
            recallIds: block('notebook_recall').empty ? [] : notes.map(note => note.id) };
        turn.recallTrace = { layer: 'local', hits: turn.promptMeta.recallIds };
        turn.storyTime = '';
        const latestUser = hot.findLast(msg => msg.from === 'me');
        turn.brainRevision = turn.poked && !ids.size || ids.has(latestUser?.id) ? (phone.userRevision ?? 0) : null;
        return { messages, transcriptMessage: built.messageOf('input'), meta: turn.promptMeta,
            imageCandidates: signal.filter(msg => msg.from === 'me' && msg.kind === 'image' && msg.imagePending === true && msg.src),
            included: new Set([...recent, ...signal].map(msg => msg.id)) };
    }
    async function request(turn) {
        const include = ({ included, imageCandidates }, signal) => {
            const pictures = new Set(imageCandidates.map(msg => msg.id));
            return scope.mutatePhone(p => {
                signal?.throwIfAborted();
                for (const msg of p.threads[BRAIN].hotMessages) {
                    if (msg.from !== 'me' || msg.kind === 'retracted' || !included.has(msg.id)) continue;
                    msg.seenByPeer = true;
                    if (pictures.has(msg.id)) delete msg.imagePending; // 图只随第一次请求带
                }
            });
        };
        const phone = scope.getPhoneState();
        turn.allowSearch = searchAllowed({ settings: getSettings(), contact: phone.contacts[BRAIN] });
        if (turn.allowSearch) {
            const text = phone.threads[BRAIN].hotMessages.filter(msg => msg.kind !== 'retracted').slice(-6).map(msg => msg.text).join(' ');
            turn.feedCandidates = await ctx.search.candidatesFor({ text, signal: turn.controller?.signal });
        }
        turn.controller?.signal.throwIfAborted();
        const prompt = build(turn);
        if (!prompt.imageCandidates.length) {
            turn.controller?.signal.throwIfAborted();
            await include(prompt, turn.controller?.signal);
            return { messages: prompt.messages, maxTokens, forceSubApi: true };
        }
        const prepareMessages = turnImages({
            ctx, threadId: BRAIN, build: () => build(turn), include, alive: () => !!scope.getPhoneState()?.threads[BRAIN],
            captioned: ids => scope.getPhoneState().threads[BRAIN].hotMessages.filter(msg => ids.has(msg.id) && msg.vision?.caption).length,
        });
        return { prepareMessages, maxTokens, forceSubApi: true };
    }
    async function accept(turn) {
        await ctx.feats.markTold(turn.featIds);
        if (!turn.reply?.later || turn.brainRevision == null) return;
        await scope.mutatePhone(phone => {
            if (!kernel.isEnabled() || phone.profile?.later === false || (phone.userRevision ?? 0) !== turn.brainRevision) return;
            phone.later = turn.reply.later;
            if (phone.later.choice) phone.later.facePick = turn.avatarChoices?.pick(BRAIN, phone.later.choice) || null;
        });
        arm();
    }
    async function agreement(record) {
        if (!kernel.isEnabled()) return;
        const now = clock.now();
        await scope.mutatePhone(p => {
            p.reminders = (p.reminders ?? []).filter(item => item.id !== record.id);
            if (record.state !== 'active') return;
            const time = /(?:^|\D)(\d{1,2})[:：](\d{2})(?!\d)/.exec(record.whenText);
            if (!time) return;
            const zone = realTime(now, getSettings(), offsetMinutes);
            const date = /(?:(\d{4})\s*[-/.年]\s*)?(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?=\s*[日号]|\s|$)/.exec(record.whenText);
            const local = new Date(now + zone.offset * 60000);
            if (date) {
                local.setUTCFullYear(date[1] ? +date[1] : local.getUTCFullYear(), +date[2] - 1, +date[3]);
                if (local.getUTCMonth() !== +date[2] - 1 || local.getUTCDate() !== +date[3]) return;
            }
            else if (/明天/.test(record.whenText)) local.setUTCDate(local.getUTCDate() + 1);
            else if (/后天/.test(record.whenText)) local.setUTCDate(local.getUTCDate() + 2);
            let hour = +time[1];
            if (hour < 12 && /(?:下午|傍晚|晚上|夜里)\s*\d{1,2}[:：]/.test(record.whenText)) hour += 12;
            if (hour > 23 || +time[2] > 59) return;
            local.setUTCHours(hour, +time[2], 0, 0);
            let at = local.getTime() - zone.offset * 60000;
            if (at <= now && !date && !/今天/.test(record.whenText)) at += DAY;
            if (at <= now) return;
            p.reminders.push({ id: record.id, at, text: `约定提醒：${record.text}` });
        });
        arm();
    }
    return { api, request, accept, agreement, arm, self, archives, farmer,
        ensure: async () => { if (unready(scope.getPhoneState())) await store.mutateSettings(ensure); await ctx.account.ensure(); },
        parse(raw, options, turn) {
            const { now, zone } = turn.brainClock;
            return brainReply(raw, options, now, zone);
        },
        module: { id: BRAIN,
            async activate() {
                const stuck = phone => [BRAIN, FARMER].flatMap(id => phone?.threads[id]?.hotMessages ?? []).filter(msg => msg.from === 'me' && msg.deliveryState === 'pending');
                if (stuck(scope.getPhoneState()).length) await scope.mutatePhone(phone => { for (const msg of stuck(phone)) msg.deliveryState = 'failed'; });
                await deliver();
            },
            deactivate() { kernel.timers.clearTimeout(timer); timer = null; knowledge.stop(); },
        } };
}
