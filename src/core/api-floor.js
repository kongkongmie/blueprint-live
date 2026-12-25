import { newId } from './uuid.js';
import { applyNotebookEdit } from './api-notebook.js';
import { floorMemory } from '../memory/floor-record.js';
import { createFloorSession } from './floor-session.js';
import { createFloorRollback } from './floor-rollback.js';
import { createFloorFeed, chatFeedEvents } from './floor-feed.js';
import { createFloorPeek, pendingPeekNotice } from './floor-peek.js';
import { applyAgreements, candidateEvents, createFloorAgreements, promptAgreements } from './floor-agreements.js';
import { LiveError } from './errors.js';
import { FLOOR_KEY, lastFloorEntry, readFloor } from '../storage/floor-replay.js';
import { patchFloorPhone, readFloorPhone } from '../memory/floor-phone.js';
import { readStoryContext } from '../memory/context-reader.js';
import { buildChatMessages } from '../memory/prompt-builder.js';
import { splitFeed } from '../social/feed-protocol.js';
import { parseReply, stripThinking } from '../memory/line-protocol.js';
import { matchQuote } from '../memory/message-format.js';
import { clockText } from '../memory/relative-time.js';
import { resolveFloorTime } from '../memory/floor-time.js';
import { buildRoundRecord } from '../memory/round-record.js';
import { renderTemplate, resolvePrompt } from '../memory/prompts.js';
import { groupsFrom, groupRoster, parseGroupReply } from './floor-groups.js';
import { createThread } from '../storage/schema.js';
import { createFloorRich, settleByReply, storable, withInputImages } from './floor-rich.js';
import { isContactHomeChat } from './state-view.js';
import { mergedPeople } from '../memory/story-names.js';
import { buildWebShare } from '../memory/share-protocol.js';
import { searchAllowed, siteInfo } from '../media/search.js';
import { safeHttpUrl } from '../media/sanitize.js';

const reject = message => new LiveError('rejected', message);
const isStoryRow = row => row && !row.is_user && !row.is_system && row.extra?.type !== 'narrator';
const publicMessage = ({ id, threadId, from, text, kind, speaker, roundId }) =>
    ({ id, threadId, from, text, kind, speaker, roundId });
// 提示词和存档里不带的本地字段（草稿号、投递状态等）。
const LOCAL_FIELDS = ['id', 'createdAt', 'displayTime', 'deliveryState', 'visibility', 'markedForStory', 'origin', 'turnId', 'bubbleIndex', 'archived', 'imagePending', 'seenByPeer', 'storyTime'];
const roundsOf = row => readFloor(row)?.entries.filter(e => e.type === 'round').length ?? 0;
const REPLY_KINDS = new Set(['text', 'sticker', 'image', 'voice', 'transfer', 'redpacket', 'location', 'link', 'share', 'call', 'poke']);

export function createFloorApi(ctx) {
    const { host, kernel, bus, getSettings, subApi, getBaseState, clock, stickers, offsetMinutes, store } = ctx;
    const session = createFloorSession({ host, isEnabled: () => kernel.isEnabled(), scripted: true });
    let pending;
    let largePromptConfirmation;
    let focus = null; // 回看的历史楼；null = 跟随最新楼
    let enteredChat = null; // 明确点过楼层入口后，即使没有摘要也要留在同层只读视图
    let gen = null; // 正文生成中，暂存源候选以及本次新写的草稿
    let deferred = []; // 生成中按下发送的会话，等本层落定再发
    let draftFlush = Promise.resolve();
    let viewEpoch = 0;
    const bufferedDrafts = new Set(); // 流式生成时不触发酒馆整档保存
    let chatSerial = 0; // 换聊天 / 关总开关就放弃排队中的旧楼修复
    const off = [];
    const changed = () => bus.emit('floor:changed', { chatId: host.getChatId() });
    function invalidate() {
        viewEpoch++;
        largePromptConfirmation = null;
        session.invalidate();
        pending?.abort();
        changed();
    }
    const latestStory = rows => rows.findLastIndex(row => isStoryRow(row) && !row.is_hidden && !row.extra?.isHidden);
    function onSwipe(floorIndex) {
        if (!ctx.isStoryChat()) return;
        const row = host.getChat()[floorIndex];
        // 酒馆新建候选时已备份旧候选，却仍沿用旧候选的 extra。
        if (row?.extra && Array.isArray(row.swipes) && row.swipe_id === row.swipes.length) {
            delete row.extra[FLOOR_KEY];
        }
        invalidate();
    }
    function onChat() {
        enteredChat = null;
        focus = null;
        gen = null;
        for (const item of deferred.splice(0)) item.resolve({ kept: true });
        invalidate();
        saveRetainedDrafts();
        chatSerial++;
        repairSoon();
    }
    /** 旧楼里写错位置的 phone 行：打开聊天、扩展就绪、正文生成结束后顺手修。 */
    function repairSoon() {
        const serial = chatSerial;
        const chatId = host.getChatId();
        const valid = () => serial === chatSerial && kernel.isEnabled() && ctx.isStoryChat() && !gen && !pending
            && host.getChatId() === chatId && !host.getHomeChatRef?.()?.isGroup;
        Promise.resolve().then(async () => {
            await whenFree();
            const { moved } = await session.repair(valid);
            if (!moved.length || host.getChatId() !== chatId) return;
            for (const index of moved) await host.redrawMessage?.(index);
            changed();
        }).catch(error => ctx.logger?.warn?.('[蓝图Live] 旧楼手机行修复失败', error));
    }
    function onGenerationStart(type, _params, dryRun) {
        if (dryRun || type === 'quiet' || type === 'impersonate' || !kernel.isEnabled()) return;
        if (gen) onGenerationEnd();
        largePromptConfirmation = null;
        const rows = host.getChat() ?? [];
        const index = latestStory(rows);
        const row = rows[index];
        const swipeId = row?.swipe_id;
        // 酒馆向右新建候选时，生成开始前已把 swipe_id 切到尚不存在的候选。
        const originalSwipe = type === 'swipe' && Array.isArray(row?.swipes) && swipeId === row.swipes.length ? swipeId - 1 : swipeId;
        gen = { chatKey: draftChatKey(host.getChatId()), baseIndex: index, swipeId, row, mes: row?.mes,
            floor: draftFloorOf(index, row, originalSwipe), drafts: new Map() };
        changed();
    }
    function onGenerationEnd(stopped = false) {
        const start = gen;
        if (!start) return;
        gen = null;
        const rows = host.getChat() ?? [];
        const index = latestStory(rows);
        const row = rows[index];
        const settled = !stopped && start.chatKey === draftChatKey(host.getChatId()) && isStoryRow(row)
            && (index !== start.baseIndex || row !== start.row || row.swipe_id !== start.swipeId || row.mes !== start.mes);
        const waiting = deferred.splice(0);
        const loc = settled && locate();
        if (loc && (waiting.length || start.drafts.size)) {
            draftFlush = settleDrafts(loc, index, [...start.drafts.values()], waiting);
        } else { // 生成失败或被停止：草稿留在原层
            for (const item of waiting) item.resolve({ kept: true });
            saveRetainedDrafts();
        }
        changed();
        Promise.resolve(draftFlush).then(repairSoon);
    }
    function stop() {
        enteredChat = null;
        chatSerial++;
        for (const unsubscribe of off.splice(0)) unsubscribe();
        for (const item of deferred.splice(0)) item.resolve({ kept: true });
        gen = null;
        focus = null;
        invalidate();
        release();
    }
    const module = {
        id: 'floor-phone',
        activate() {
            const t = host.eventTypes ?? {};
            for (const name of ['CHAT_CHANGED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_EDITED', 'MESSAGE_SENT', 'MESSAGE_RECEIVED']) {
                const type = t[name];
                // 酒馆在开始生成后才通知用户楼已发出。收到正文楼以外的旧式通知时补一次收尾。
                const handler = name === 'MESSAGE_SWIPED' ? onSwipe : name === 'CHAT_CHANGED' ? onChat
                    : name === 'MESSAGE_SENT' ? index => {
                        if (!host.getChat()?.[index]?.is_user) onGenerationEnd();
                        invalidate();
                    } : invalidate;
                if (type) off.push(host.on(type, handler));
            }
            if (t.GENERATION_ENDED) off.push(host.on(t.GENERATION_ENDED, () => onGenerationEnd()));
            if (t.GENERATION_STOPPED) off.push(host.on(t.GENERATION_STOPPED, () => onGenerationEnd(true)));
            saveRetainedDrafts();
            repairSoon();
            off.push(bus.on('message:typing', p => { if (!p.typing) release(); }));
        },
        deactivate: stop,
        dispose: stop,
    };

    /** 当前聊天里的同层环境；不是角色单聊或没有角色楼时为 null。 */
    function locate(base = null) {
        if (!ctx.isStoryChat() || !kernel.isEnabled()) return null;
        const home = host.getHomeChatRef?.();
        const raw = host.getCardRawSources?.();
        const name = raw?.charName || home?.charName;
        const chatId = host.getChatId();
        if (!name || home?.isGroup || raw?.isGroup || chatId == null || chatId === '') return null;
        const rows = host.getChat();
        if (!Array.isArray(rows)) return null;
        const snapshot = session.current();
        const latest = gen ? gen.baseIndex : snapshot?.floorIndex ?? latestStory(rows);
        if (!Number.isSafeInteger(latest) || latest < 0 || !isStoryRow(rows[latest])) return null;
        const avatar = raw?.avatar || home?.avatar || '';
        const dmId = 'dm:' + (avatar || name);
        const contact = Object.values((base ?? getBaseState(chatId)).contacts).find(c =>
            c.personaSource !== 'phone' && c.source !== 'story_anchor' && c.name === name && isContactHomeChat(c, chatId)
            && (!avatar || !c.homeChat?.avatar || c.homeChat.avatar === avatar));
        const thread = { id: contact?.id ?? dmId, name, kind: 'dm', avatar: host.getCharAvatar?.(name, avatar) ?? '' };
        const merged = mergedPeople((base ?? getBaseState(chatId)).appData?.storyNames, chatId);
        return { rows, chatId, snapshot, latest, raw, home, thread, dmId, contact, name, merged };
    }
    // 正文里先当陌生人收下、后来认出是谁的，旧消息读出来就归到正主名下，不改楼层里的记录
    const aliasOf = (loc, id) => { const to = loc.merged?.[id] ?? id; return to === loc.dmId ? (loc.mainThreadId ?? loc.thread.id) : to; };
    const groupsAt = index => groupsFrom(session.read({ through: index, limit: 0 }));
    const idsAt = (loc, index) => [...new Set([loc.thread.id, loc.dmId, ...Object.keys(groupsAt(index)), ...Object.values(getBaseState(loc.chatId).appData?.storyNames ?? {}).map(n => n.of).filter(id => getBaseState(loc.chatId).contacts[id]),
        ...Object.values(getBaseState(loc.chatId).contacts).filter(c => (c.source === 'story_anchor' && isContactHomeChat(c, loc.chatId)) || c.storyChats?.includes(String(loc.chatId))).map(c => c.id)])].filter(id => !loc.merged?.[id]);
    const nativeGroup = () => !!(host.getHomeChatRef?.()?.isGroup || host.getCardRawSources?.()?.isGroup);
    function viewIndexOf(loc) {
        return focus != null && focus < loc.latest && isStoryRow(loc.rows[focus]) ? focus : loc.latest;
    }

    function draftFloorOf(index, row, swipeId = row?.swipe_id) {
        const id = swipeId ?? 0;
        return [index, id, row?.swipe_info?.[id]?.send_date ?? row?.send_date ?? null];
    }

    function draftChatKey(chatId, raw = host.getCardRawSources?.(), home = host.getHomeChatRef?.()) {
        return JSON.stringify([chatId, raw?.avatar || home?.avatar || raw?.charName || home?.charName]);
    }

    function draftTargetAt(loc, index, threadId, generation = null) {
        const row = loc.rows[index];
        const floor = generation?.floor ?? draftFloorOf(index, row);
        const chatKey = draftChatKey(loc.chatId, loc.raw, loc.home);
        const key = JSON.stringify([chatKey, floor, threadId]);
        return { chatId: loc.chatId, chatKey, key, index, row, threadId, swipeId: floor[1], generation };
    }

    function draftTarget(threadId) {
        const loc = locate();
        if (!gateOf(loc, threadId)) return null;
        const index = viewIndexOf(loc);
        return draftTargetAt(loc, index, aliasOf(loc, threadId), index === loc.latest ? gen : null);
    }

    function floorDrafts(target) {
        let drafts = store.getChatState(target.chatId).floorDrafts?.[target.key] ?? [];
        for (const buffer of bufferedDrafts) {
            if (buffer.target.key === target.key) drafts = applyDraftEdits(drafts, buffer);
        }
        if (!drafts.length) return drafts;
        // 发出的消息沿用草稿 ID，保存成功后即使清理草稿失败也不会重发。
        const swipeId = target.swipeId === (target.row.swipe_id ?? 0) ? target.row.swipe_id : target.swipeId;
        const entries = readFloor(target.row, swipeId)?.entries ?? [];
        const sent = new Set(entries.filter(entry => entry.type === 'round').flatMap(entry => entry.input.map(message => message.id)));
        return drafts.filter(draft => !sent.has(draft.id));
    }

    function draftError(st) {
        if (st.historical) return '正在回看历史楼，手机只读；回到最新楼才能操作';
        if (st.readOnly && !st.generating) return '这楼正文没有写摘要，手机暂时只能看';
        return null;
    }

    function assertDraftTarget(target, threadId) {
        const active = draftTarget(threadId);
        if (!target || target.key !== active?.key || target.row !== active.row || target.generation !== active.generation) {
            throw reject('当前聊天、楼层或候选已变化，请刷新后重试');
        }
        const error = draftError(status());
        if (error) throw reject(error);
    }

    async function queueFloorDraft(threadId, target, draft) {
        assertDraftTarget(target, threadId);
        draft = storable(draft);
        if (target.generation) {
            bufferAt(target).added.push(draft);
            return;
        }
        return writeDrafts(target, chat => { ((chat.floorDrafts ??= {})[target.key] ??= []).push(draft); });
    }

    async function removeFloorDraft(threadId, target, draftId) {
        assertDraftTarget(target, threadId);
        if (!floorDrafts(target).some(draft => draft.id === draftId)) return false;
        if (target.generation) {
            bufferAt(target).removed.add(draftId);
            return true;
        }
        for (const buffer of bufferedDrafts) {
            if (buffer.target.key === target.key) buffer.removed.add(draftId);
        }
        return writeDrafts(target, chat => {
            const drafts = chat.floorDrafts?.[target.key] ?? [];
            setFloorDrafts(chat, target.key, drafts.filter(draft => draft.id !== draftId));
            return drafts.some(draft => draft.id === draftId);
        });
    }

    function writeDrafts(target, update) {
        return store.mutateChat(chat => {
            if (draftChatKey(host.getChatId()) !== target.chatKey) throw reject('当前正文已切换，请重新操作');
            return update(chat);
        }, target.chatId);
    }

    function setFloorDrafts(chat, key, drafts) {
        if (drafts.length) (chat.floorDrafts ??= {})[key] = drafts;
        else if (chat.floorDrafts) delete chat.floorDrafts[key];
    }

    function bufferAt(target) {
        const drafts = target.generation.drafts;
        if (!drafts.has(target.key)) {
            const buffer = { target, added: [], removed: new Set() };
            bufferedDrafts.add(buffer);
            drafts.set(target.key, buffer);
        }
        return drafts.get(target.key);
    }

    function applyDraftEdits(drafts, { added, removed }) {
        const existing = new Set(drafts.map(draft => draft.id));
        return [...drafts, ...added.filter(draft => !existing.has(draft.id))].filter(draft => !removed.has(draft.id));
    }

    function saveRetainedDrafts() {
        const chatKey = draftChatKey(host.getChatId());
        const retained = [...bufferedDrafts].filter(buffer => !buffer.saving && buffer.target.chatKey === chatKey);
        if (!retained.length || gen) return;
        draftFlush = settleDrafts(null, null, retained, []);
    }

    /** 同层状态：界面据此显示「同层 · N 楼」、只读提示和生成中提示。 */
    function status(base = null) {
        const loc = locate(base);
        if (!loc) return { active: false, enabled: kernel.isEnabled(), unsupportedGroup: kernel.isEnabled() && nativeGroup() };
        const index = viewIndexOf(loc);
        const row = loc.rows[index];
        const historical = index !== loc.latest;
        const summaryOk = patchFloorPhone(row.mes, null).ok;
        const writable = !historical && !!loc.snapshot && loc.snapshot.floorIndex === index && summaryOk;
        const floor = readFloor(row);
        const original = floor?.originalSummary;
        const canRestoreSummary = writable && !gen && !pending && typeof original === 'string'
            && readFloorPhone(row.mes) !== readFloorPhone('<meow_FM>' + original + '</meow_FM>');
        return {
            active: true, chatId: loc.chatId, floorIndex: index, latestIndex: loc.latest, swipeId: row.swipe_id ?? null,
            historical, generating: !!gen, readOnly: !writable && !gen, summaryOk,
            canRestoreSummary, summaryVersion: floor?.version ?? 0,
            canUndoRollback: writable && !gen && !pending && !!floor?.rolledBack && floor.rolledBack.version === floor.version,
            label: `同层 · ${index} 楼`, threadId: loc.thread.id, contactId: loc.contact?.id ?? null, deferred: deferred.length,
            gated: gateOf(loc), threadIds: idsAt(loc, index),
        };
    }
    // 从未点过楼层入口的聊天，按已有摘要 / 路径判断要不要接管。
    const hasFloorData = (rows, index) => rows.slice(0, index + 1).some(row => readFloor(row));
    function gateOf(loc, threadId = null) {
        if (!loc?.contact) return false;
        if (threadId != null && !idsAt(loc, viewIndexOf(loc)).includes(threadId)) return false;
        if (enteredChat === loc.chatId) return true;
        const row = loc.rows[viewIndexOf(loc)];
        return patchFloorPhone(row.mes, null).ok || hasFloorData(loc.rows, loc.latest);
    }
    const gate = threadId => kernel.isEnabled() && ctx.isStoryChat() && (nativeGroup() || gateOf(locate(), threadId));

    function scope({ floorIndex, threadId } = {}) {
        const loc = locate();
        if (!loc) return null;
        const index = floorIndex ?? viewIndexOf(loc);
        const row = loc.rows[index];
        if (!Number.isSafeInteger(index) || !isStoryRow(row)) return null;
        const id = aliasOf(loc, threadId ?? loc.thread.id);
        const group = groupsAt(index)[id];
        const contact = getBaseState(loc.chatId).contacts[id];
        if (!idsAt(loc, index).includes(id)) return null;
        const thread = group ?? (id === loc.thread.id ? loc.thread : { id, name: contact.name, kind: 'dm' });
        return { ...loc, row, index, thread, group, contact, mainThreadId: loc.thread.id };
    }

    function storyAt(rows, index, rules = {}) {
        return readStoryContext(rows.slice(0, index + 1), { ...rules, clean: host.cleanStory, megaTail: '' });
    }
    const fallbackClock = () => clockText(clock.now(), offsetMinutes);
    /** 本层剧情时间：摘要时间 → 上一层 → 现实时钟兜底；同层聊了几轮就顺延几分钟。 */
    function timeAt(rows, index, rounds = roundsOf(rows[index])) {
        return resolveFloorTime(rows, index, { rounds, fallback: fallbackClock() });
    }
    function storyTime() {
        const loc = locate();
        if (!loc) return null;
        const index = viewIndexOf(loc);
        return timeAt(loc.rows, index);
    }
    /** 给 readStoryContext 的结果换上同层口径：只读到当前查看的楼，时间按楼取。 */
    function adjustStory(story, rows) {
        const loc = locate();
        if (!loc || rows !== loc.rows) return story;
        const index = viewIndexOf(loc);
        const time = timeAt(rows, index).text;
        if (index === loc.rows.length - 1 && story.time === time) return story;
        const past = readStoryContext(rows.slice(0, index + 1), { clean: host.cleanStory, megaTail: '' });
        return { ...story, latest: past.latest, recent: past.recent, time, plot: past.plot, anchor: past.anchor, scene: past.scene };
    }

    function toPhoneMessage(m, loc) {
        const mine = m.from === 'me';
        return {
            ...m, from: mine ? 'me' : aliasOf(loc, m.from === 'peer' ? m.threadId : m.from), threadId: aliasOf(loc, m.threadId),
            createdAt: m.createdAt ?? 0, displayTime: m.displayTime ?? '', deliveryState: 'sent',
            visibility: m.visibility ?? 'private', markedForStory: false, origin: m.origin ?? 'live', seenByPeer: m.seenByPeer ?? true,
        };
    }
    /** 把当前楼层路径叠到手机状态上：消息只来自路径，忙线与主动消息一律关闭。 */
    function overlay(base, chatId) {
        const st = status(base);
        if (!st.active || String(chatId) !== String(st.chatId) || !st.gated) return base;
        const loc = locate(base);
        const replay = session.read({ through: st.floorIndex, limit: 0 });
        const mine = replay.messages.filter(m => aliasOf(loc, m.threadId) === loc.thread.id).map(m => toPhoneMessage(m, loc));
        const id = loc.thread.id;
        const draftsAt = tid => floorDrafts(draftTargetAt(loc, st.floorIndex, tid, st.historical ? null : gen));
        const threads = { ...base.threads, [id]: { ...(base.threads[id] ?? createThread(id)), ...floorMemory(replay, [id, loc.dmId]), recalled: [], recallTrace: null, hotMessages: mine, draftMessages: draftsAt(id), unreadCount: 0, pendingTurn: null } };
        const contacts = { ...base.contacts, [id]: base.contacts[id].presence === 'meeting' ? base.contacts[id] : { ...base.contacts[id], presence: 'online' } };
        const groups = groupsFrom(replay);
        for (const tid of st.threadIds) {
            if (tid === id || tid === loc.dmId) continue;
            const group = groups[tid];
            if (group) contacts[tid] = { ...group, source: 'floor_group', presence: 'online' };
            threads[tid] = {
                ...(base.threads[tid] ?? createThread(tid)), ...(group ?? {}),
                ...(!group && { ...floorMemory(replay, [tid]), recalled: [], recallTrace: null }),
                hotMessages: replay.messages.filter(m => aliasOf(loc, m.threadId) === tid).map(m => toPhoneMessage(m, loc)),
                draftMessages: draftsAt(tid),
                unreadCount: 0, pendingTurn: null,
            };
        }
        for (const gone of Object.keys(loc.merged)) { delete contacts[gone]; delete threads[gone]; }
        const { list: agreements } = applyAgreements(replay.events, tid => aliasOf(loc, tid));
        return { ...base, threads, contacts, agreements, feed: feed.view(replay.events, chatId), groups: { ...base.groups, ...groups }, routineEnabled: false, floor: st };
    }

    function view(args) {
        const s = scope(args);
        if (!s) return null;
        const { thread, rows, row, index, chatId } = s;
        const replay = session.read({ through: index });
        const entry = lastFloorEntry(readFloor(row));
        const lastRound = entry?.type === 'round' && aliasOf(s, entry.input?.[0]?.threadId) === thread.id
            ? { roundId: entry.id, selectedReplyId: entry.selectedReplyId, replyIds: entry.replies.map(r => r.id) }
            : null;
        const st = status();
        return {
            chatId, floorIndex: index, swipeId: row.swipe_id ?? null,
            readOnly: st.floorIndex !== index || st.readOnly,
            time: timeAt(rows, index).text,
            threads: [s.mainThreadId === thread.id ? thread : locate().thread, ...Object.values(groupsAt(index))], threadId: thread.id,
            messages: replay.messages.filter(m => !m.displayHidden && aliasOf(s, m.threadId) === thread.id).map(m => publicMessage({ ...m, threadId: thread.id })), lastRound,
            hiddenIds: replay.messages.filter(m => m.displayHidden && aliasOf(s, m.threadId) === thread.id).map(m => m.id),
        };
    }

    // 表情清单是随机抽的。同一轮之前固定下来，用户确认过的 token 数才对得上。
    let sampled = { key: '', names: [] };
    function stickerNames(s) {
        const key = JSON.stringify([s.chatId, s.index, s.row.swipe_id, roundsOf(s.row), s.thread.id]);
        if (sampled.key !== key) sampled = { key, names: stickers?.sample?.(s.contact ?? null) ?? [] };
        return sampled.names;
    }

    function promptFor(s, input, beforeReply, visionPatches = [], feedCandidates = []) {
        const { raw, thread, home, chatId, index, rows } = s;
        const settings = getSettings();
        const replay = session.read({
            through: index, beforeReply, limit: settings.rules.phoneHistoryLimit,
            visible: m => aliasOf(s, m.threadId) === thread.id && m.visibility !== 'internal',
        });
        const inputIds = new Set(input.map(m => m.id));
        const hotMessages = [...replay.originals, ...(!beforeReply ? input : [])]
            .map(({ innerVoice, ...bubble }) => ({
                ...bubble, threadId: thread.id,
                ...(settings.api.modelImages.enabled && bubble.kind === 'image' && bubble.src && inputIds.has(bubble.id) && { imagePending: true }),
                ...visionPatches.find(p => p.id === bubble.id)?.set,
            }));
        const saved = Object.values(getBaseState(chatId).contacts).find(c =>
            c.id === thread.id || (thread.id === s.mainThreadId && home?.avatar && c.homeChat?.avatar === home.avatar && String(c.homeChat?.chatId) === String(chatId)));
        const contacts = getBaseState(chatId).contacts;
        const cardPersona = raw?.fields?.map(f => stripThinking(f.content)).filter(Boolean).join('\n') ?? '';
        const ownPersona = c => c.id === s.mainThreadId ? cardPersona : stripThinking(c.personaCard ?? '');
        // 小号：人还是那个人，人设取正主的，另说明用户知不知道
        const personaOf = c => {
            const owner = contacts[c.altOf], real = owner?.name || c.altReal;
            if (!real) return ownPersona(c);
            const note = renderTemplate(resolvePrompt(c.altKnown ? 'story_alt_known' : 'story_alt_hidden', settings).text, { handle: c.name, real });
            return [note, owner && ownPersona(owner).replace(/\{\{char\}\}/gi, real), ownPersona(c)].filter(Boolean).join('\n');
        };
        const personaCard = s.group ? groupRoster(s.group, contacts, personaOf) : thread.id === s.mainThreadId ? cardPersona : personaOf(saved ?? {});
        const story = storyAt(rows, index, settings.rules.storyHistory);
        // 历史大总结可能混有不可拆分的手机内容。只给角色安全的正文素材。
        const withoutPhone = text => String(text ?? '').replace(/【[^【】@]{1,40}@[^】]*】|<!--\s*手机名片[^\n]*?-->/g, '');
        const safeStory = {
            ...story, megaTail: '', time: timeAt(rows, index).text,
            recent: story.recent.map(({ fm: { phone, ...fm }, ...item }) => ({ ...item, fm })),
            latest: null, chatHistory: story.chatHistory.map(item => ({ ...item, text: withoutPhone(item.text) })),
        };
        // 重抽时只去掉被替换回复的候选；用户对更早约定的操作照常生效。
        const path = session.read({ through: index, limit: 0 }).events.filter(e =>
            !(beforeReply && e.floorIndex === index && e.roundId === beforeReply.roundId && e.replyId));
        const agreements = promptAgreements(applyAgreements(path, tid => aliasOf(s, tid)).list,
            thread.id, groupsAt(index));
        // 动态和气泡共用一次请求。重抽使用原来的轮次和回复前的动态快照。
        const turnIds = new Set(replay.messages.filter(m => m.roundId).map(m => m.roundId));
        const social = { feed: feed.view(path, chatId), contacts, threads: { [thread.id]: thread } };
        const prompt = buildChatMessages({
            settings, floorPhone: true, allowSearch: feedCandidates.length > 0, feedCandidates, feedState: social, feedRound: turnIds.size + (beforeReply ? 0 : 1),
            chatState: {
                worldMode: 'story_attached',
                agreements,
                contacts: { [thread.id]: { ...thread, personaCard, profileDeck: s.group ? null : saved?.profileDeck } },
                threads: { [thread.id]: { id: thread.id, kind: thread.kind, hotMessages,
                    ...(!s.group && floorMemory(replay, [thread.id, ...(thread.id === s.mainThreadId ? [s.dmId] : [])])) } },
            },
            contactId: thread.id, userBatchIds: input.map(m => m.id), story: safeStory,
            stickers: stickerNames(s),
            quotePool: replay.messages.filter(m => aliasOf(s, m.threadId) === thread.id).map(m => toPhoneMessage(m, s)),
            now: clock.now(), userName: host.getUserName?.(), tavernPersona: host.getUserPersona?.(),
            budget: ctx.budgetTokens, offsetMinutes: ctx.offsetMinutes,
            ...(s.group ? { groupTask: { name: s.group.name, roster: groupRoster(s.group, contacts, () => '') } } : {}),
            peekNotice: pendingPeekNotice(replay, thread.id, settings),
        });
        return { prompt, social, firstSend: !replay.messages.some(m => m.roundId && m.from === 'me' && aliasOf(s, m.threadId) === thread.id) };
    }

    /** 「逛」：给本轮挑几条真实网页；群聊、没开总开关或这个人单独关了就没有。 */
    function webFeeds(s, input, signal) {
        const contact = getBaseState(s.chatId).contacts[s.thread.id] ?? s.contact ?? {};
        if (s.group || !ctx.search || !searchAllowed({ settings: getSettings(), contact })) return [];
        const recent = session.read({ through: s.index, limit: 0 }).messages.filter(m => aliasOf(s, m.threadId) === s.thread.id).slice(-4);
        const text = [...recent, ...input].filter(m => m.kind !== 'retracted').map(m => m.text ?? '').join(' ');
        const picked = ctx.search.pickCandidates({ text, persona: `${contact.personaCard ?? ''} ${contact.chatVoice ?? ''}` });
        ctx.search.refreshDue({ signal }).catch(() => {}); // 不等它，下一轮用上
        return picked;
    }
    /** 「转发 F1」换成真实链接；只认本轮给过的编号，一轮一条。 */
    function webShares(list, feeds) {
        let sharedUrl = '';
        const bubbles = list.flatMap(bubble => {
            if (bubble.kind !== 'forward') return [bubble];
            const hit = feeds.find(c => c.ref === bubble.ref);
            const url = hit && !sharedUrl ? safeHttpUrl(hit.url) : '';
            if (!url) return [];
            sharedUrl = url;
            return [{ kind: 'share', share: buildWebShare(siteInfo(url), hit, url) }];
        });
        return { bubbles, sharedUrl };
    }

    const uuid = () => newId();
    function inputFrom(s, payloads, useDraftIds) {
        const now = clock.now();
        const time = timeAt(s.rows, s.index, roundsOf(s.row)).text;
        return payloads.map((p, i) => {
            const body = storable(Object.fromEntries(Object.entries(p).filter(([k]) => !LOCAL_FIELDS.includes(k))));
            return {
                kind: 'text', ...body, id: useDraftIds ? p.id : uuid(), threadId: s.thread.id, from: 'me',
                speaker: host.getUserName?.() || '用户', threadName: s.thread.name, createdAt: now + i, displayTime: clockText(now, offsetMinutes),
                ...(time ? { storyTime: time } : {}),
                ...(s.group ? { visibility: 'group', threadName: s.thread.name } : {}),
            };
        });
    }
    function replyFrom(s, bubbles, history, innerVoice) {
        const now = clock.now();
        const time = timeAt(s.rows, s.index, roundsOf(s.row) + 1).text;
        const messages = [];
        const patches = [];
        for (let bubble of bubbles) {
            const speaker = bubble.speaker ?? s.thread.name;
            if (bubble.kind === 'receipt') {
                const settled = settleByReply(history, bubble.action, speaker);
                if (!settled) continue;
                patches.push(settled.patch);
                bubble = { ...settled.payload, from: bubble.from };
            } else if (bubble.kind === 'retract') {
                const { text, ...rest } = bubble;
                bubble = { ...rest, kind: 'retracted', retracted: { by: bubble.from ?? s.thread.id, at: now + ctx.retractions.delay(), text, seenByUser: false } };
            } else if (!REPLY_KINDS.has(bubble.kind) || (bubble.kind === 'text' && !bubble.text?.trim())) continue;
            const { quoteKeyword, innerVoice: voice, ...payload } = bubble;
            const quoteId = quoteKeyword ? matchQuote([...history, ...messages.map(m => ({ ...m, deliveryState: 'sent' }))], quoteKeyword) : null;
            const hit = bubble.kind === 'sticker' ? stickers?.resolve(bubble.sticker, s.contact ?? null) : null;
            messages.push({
                ...storable(payload), ...(quoteId ? { quoteId } : {}), ...(hit ? { stickerId: hit.stickerId } : {}),
                ...(innerVoice && voice ? { innerVoice: voice } : {}),
                id: uuid(), threadId: s.thread.id, from: bubble.from ?? 'peer', speaker, threadName: s.thread.name,
                ...(s.group ? { visibility: 'group', threadName: s.thread.name } : {}),
                createdAt: now + messages.length, displayTime: clockText(now, offsetMinutes), ...(time ? { storyTime: time } : {}),
            });
        }
        return { messages, patches };
    }

    async function perform(args, action, useDraftIds = false) {
        if (!kernel.isEnabled()) throw reject('请先打开 Live 总开关');
        const s = scope(args);
        if (!s && nativeGroup()) throw reject('同层手机暂不支持酒馆原生群聊');
        if (!s) throw reject('当前剧情没有可用的角色正文楼');
        const { row, snapshot, index, thread } = s;
        if (gen) throw reject('正文正在生成，请等本层落定后再操作手机');
        if (focus != null && focus < s.latest) throw reject('正在回看历史楼，手机只读；回到最新楼才能操作');
        if (snapshot?.floorIndex !== index) throw reject('只有当前剧情最新正文楼可以操作手机');
        if (!patchFloorPhone(row.mes, null).ok) throw reject('这楼正文没有写摘要，手机暂时只能看');
        if (pending) throw reject('本楼手机正在处理上一项操作');
        const last = lastFloorEntry(readFloor(row));
        if (action !== 'send' && (last?.type !== 'round' || last.id !== args.roundId || aliasOf(s, last.input?.[0]?.threadId) !== thread.id)) {
            throw reject('只能操作本楼最后一轮手机回复');
        }
        const controller = new AbortController();
        pending = controller;
        let optimistic = [], caught = false, sharedUrl = '';
        try {
            let operation;
            if (action === 'selectReply') {
                if (!last.replies.some(reply => reply.id === args.replyId)) throw reject('找不到这条候选回复');
                if (last.selectedReplyId === args.replyId) return view(args);
                operation = { type: action, roundId: last.id, replyId: args.replyId };
            } else {
                const text = typeof args.text === 'string' ? args.text.trim() : '';
                const payloads = Array.isArray(args.payloads) && args.payloads.length ? args.payloads : (text ? [{ kind: 'text', text }] : []);
                if (action === 'send' && !payloads.length) throw reject('请输入要发送的文字');
                const id = () => uuid();
                const roundId = action === 'send' ? id() : last.id;
                const beforeReply = action === 'regenerate' ? { floorIndex: index, roundId } : undefined;
                // 重抽时按当前状态取本轮输入，撤回过的不再带原文。
                const input = action === 'send' ? inputFrom(s, payloads, useDraftIds)
                    : session.read({ through: index, beforeReply, limit: 0 }).messages.filter(m => m.entryId === roundId);
                const feeds = webFeeds(s, input, controller.signal);
                const { prompt, social, firstSend } = promptFor(s, input, beforeReply, [], feeds);
                // 用户自己定的每次上限只管减旧内容，人设长得减不下来也照发。
                if ((ctx.budgetTokens > 0 && prompt.meta.overBudget) || input.some(m => m.kind !== 'retracted' && !prompt.includedUserMsgIds.includes(m.id))) {
                    throw reject('当前输入超出手机提示词预算，请缩短后再发送');
                }
                if (firstSend && prompt.meta.tokens > 20_000
                    && (args.confirmLargePrompt !== true || prompt.meta.tokens > (args.confirmedTokens ?? Infinity))) {
                    const confirmation = args.draftIds?.length ? uuid() : null;
                    if (confirmation) {
                        largePromptConfirmation = {
                            confirmation, chatId: s.chatId, index, row, mes: row.mes, swipeId: row.swipe_id,
                            version: snapshot.version, threadId: args.threadId, draftIds: args.draftIds, tokens: prompt.meta.tokens,
                        };
                    }
                    throw new LiveError('rejected', '首轮预计超过两万 token，请先整理设定卡组或确认直接发送', {
                        detail: { type: 'card-clean', chatId: s.chatId, tokens: prompt.meta.tokens, ...(confirmation ? { confirmation } : {}) },
                    });
                }
                if (action === 'send') {
                    optimistic = input;
                    for (const message of input) bus.emit('message:queued', { threadId: thread.id, message: toPhoneMessage(message, s) });
                }
                caught = action === 'send' && prompt.meta.blocks.some(block => block.id === 'peek_notice' && !block.empty);
                bus.emit('message:typing', { threadId: thread.id, typing: true });
                const visionPatches = [];
                const seePictures = prompt.imageCandidates.length && getSettings().api.modelImages.enabled;
                const result = await subApi.request({ messages: prompt.messages, ...(seePictures && { prepareMessages: route => withInputImages({
                    ...route, prompt, settings: getSettings().api.modelImages, read: host.readModelImage?.bind(host),
                    rebuild: () => promptFor(s, input, beforeReply, visionPatches, feeds).prompt,
                    async caption(msgId, signal) {
                        const message = input.find(m => m.id === msgId);
                        const vision = message.vision ? null : await rich.caption(message, signal);
                        if (!vision) return;
                        message.vision = vision; // 新发的随输入一起存；重抽的跟着新候选存
                        if (action !== 'send') visionPatches.push({ id: msgId, set: { vision } });
                    },
                }) }), maxTokens: ctx.maxTokens, signal: controller.signal });
                controller.signal.throwIfAborted();
                const names = stickers?.knownNames?.(s.contact ?? null) ?? [];
                const groupResult = s.group ? splitFeed(stripThinking(result.text)) : null;
                const parsed = s.group ? parseGroupReply(groupResult.text, s.group, getBaseState(s.chatId).contacts, names, prompt.meta.userLabel)
                    : parseReply(result.text, { speaker: s.contact?.name, stickers: names, innerVoice: prompt.meta.innerVoiceRuleTokens > 0 });
                const swapped = webShares(parsed.bubbles, feeds), bubbles = swapped.bubbles;
                sharedUrl = swapped.sharedUrl;
                const history = session.read({ through: index, beforeReply }).messages.filter(m => aliasOf(s, m.threadId) === thread.id).map(m => toPhoneMessage(m, s));
                const { messages, patches } = replyFrom(s, bubbles, action === 'send' ? [...history, ...input.map(m => toPhoneMessage(m, s))] : history, prompt.meta.innerVoiceRuleTokens > 0);
                if (!messages.length) throw reject('角色没有返回可用的文字消息');
                const notes = prompt.meta.blocks.some(b => b.id === 'notebook_rules' && !b.empty)
                    ? parsed?.notes?.map(note => ({ ...note, recordId: id() })) : null;
                const events = candidateEvents(parsed.candidates, {
                    thread, group: s.group, sourceMsgId: input.at(-1)?.id ?? '', now: clock.now(),
                    storyTime: messages[0].storyTime,
                });
                if (notes?.length) events.push({ id: id(), threadId: thread.id, memory: { notes, at: clock.now() } });
                if (getSettings().feed.enabled && prompt.meta.blocks.some(b => b.id === 'feed_rules' && !b.empty)) {
                    const lines = groupResult?.lines ?? parsed?.feed ?? [];
                    if (lines.length) events.push(...chatFeedEvents(social, lines, {
                        rows: s.rows, threadId: thread.id, lead: s.mainThreadId, userName: host.getUserName?.() || '用户',
                        limits: getSettings().feed, actionIds: prompt.meta.feedActionIds, at: clock.now(), storyTime: messages[0].storyTime,
                    }));
                }
                const sent = buildRoundRecord({ id: roundId, at: clock.now(), meta: prompt.meta, usage: result.usage, reply: result.text,
                    notebook: ctx.getComposedState(s.chatId).threads[thread.id]?.notebook });
                const reply = { id: id(), messages, ...(events.length && { events }), ...(sent && { sent }) };
                if (visionPatches.length || patches.length) reply.patches = [...visionPatches, ...patches];
                operation = action === 'send'
                    ? { type: 'round', entry: { id: roundId, input, replies: [reply] } }
                    : { type: 'addReply', roundId, reply };
            }
            const result = await session.commit(snapshot, operation);
            if (!result.ok) {
                if (result.reason === 'backup-failed') throw reject('首次同层备份失败，原摘要已保留');
                if (result.reason === 'save-failed') throw reject('手机记录保存失败，原回复已保留，请核对存档后再试');
                throw reject('当前聊天、楼层或候选已变化，请刷新后重试');
            }
            changed();
            if (sharedUrl) await ctx.search.markShared(sharedUrl).catch(() => {});
            for (const m of operation.entry?.input ?? []) bus.emit('message:added', { threadId: thread.id, msgId: m.id });
            for (const m of operation.entry?.replies?.[0]?.messages ?? operation.reply?.messages ?? []) {
                if (m.kind === 'retracted') ctx.retractions.show(thread.id, m.id, m.retracted.at);
                bus.emit('message:added', { threadId: thread.id, msgId: m.id, ...(operation.reply && { again: true }) });
            }
            if (caught) bus.emit('feats:did', { act: 'caught' });
            return view(args);
        } catch (error) {
            const failure = controller.signal.aborted ? reject('当前聊天、楼层、候选或开关已变化，操作已结束') : error;
            if (optimistic.length) bus.emit('turn:status', { threadId: thread.id, status: 'failed', error: { kind: failure.kind ?? 'unknown', message: failure.message } });
            throw failure;
        } finally {
            if (pending === controller) pending = null;
            bus.emit('message:typing', { threadId: thread.id, typing: false });
        }
    }

    /** 手机上点「发送」：草稿整批成为本层一轮；正文生成中则先记下，等本层落定再发。 */
    async function sendDrafts({ threadId, draftIds = [], confirmLargePrompt, confirmation } = {}, target = draftTarget(threadId), queued = null) {
        if (!kernel.isEnabled()) throw reject('请先打开 Live 总开关');
        const st = status();
        if (confirmLargePrompt === true) {
            const ticket = largePromptConfirmation;
            const s = scope({ threadId });
            if (!ticket || !confirmation || ticket.confirmation !== confirmation || !target || !s || gen || st.readOnly
                || ticket.chatId !== s.chatId || ticket.threadId !== threadId || ticket.index !== s.index
                || ticket.row !== s.row || ticket.mes !== s.row.mes || ticket.swipeId !== s.row.swipe_id
                || ticket.version !== s.snapshot?.version) {
                throw reject('确认已失效，请回到当前楼重新发送；草稿仍在');
            }
            largePromptConfirmation = null;
            return finishDrafts(threadId, target, ticket.draftIds, ticket.tokens);
        }
        if (st.unsupportedGroup) throw reject('同层手机暂不支持酒馆原生群聊');
        if (!st.active) throw reject('当前剧情没有可用的角色正文楼');
        if (!target) throw reject('当前楼层没有这个会话');
        assertDraftTarget(target, threadId);
        if (target.generation) {
            return new Promise(resolve => {
                deferred.push({ threadId, target, draftIds: [...draftIds], queued, resolve });
                changed();
                bus.emit('draft:changed', { threadId, op: 'deferred', count: draftIds.length + (queued ? 1 : 0) });
            });
        }
        const extra = queued && await queued;
        return finishDrafts(threadId, target, extra ? [...draftIds, extra.id] : draftIds);
    }
    async function finishDrafts(threadId, target, draftIds, confirmedTokens) {
        assertDraftTarget(target, threadId);
        const ids = new Set(draftIds);
        const drafts = floorDrafts(target).filter(d => ids.has(d.id));
        if (confirmedTokens != null && drafts.length !== ids.size) throw reject('草稿已变化，请重新发送');
        if (!drafts.length) return { kept: true };
        const result = await perform({ payloads: drafts, threadId, draftIds,
            confirmLargePrompt: confirmedTokens != null, confirmedTokens }, 'send', true);
        try {
            await writeDrafts(target, chat => {
                const drafts = chat.floorDrafts?.[target.key] ?? [];
                setFloorDrafts(chat, target.key, drafts.filter(d => !ids.has(d.id)));
            });
        } catch (error) {
            ctx.logger?.warn?.('[蓝图Live] 同层消息已发送，草稿清理失败', error);
        }
        bus.emit('draft:changed', { threadId, op: 'committed', count: drafts.length });
        return result;
    }

    async function settleDrafts(loc, index, buffers, waiting) {
        const destinations = new Map(loc ? idsAt(loc, index).map(id => [id, draftTargetAt(loc, index, id)]) : []);
        const epoch = viewEpoch;
        const batches = new Map();
        function addBatch(target, ids) {
            if (!batches.has(target.key)) batches.set(target.key, { target, ids: new Set() });
            for (const id of ids) batches.get(target.key).ids.add(id);
        }
        for (const buffer of buffers) {
            buffer.saving = true;
            addBatch(buffer.target, buffer.added.map(draft => draft.id));
        }
        const ready = [];
        for (const item of waiting) {
            if (!destinations.has(item.target.threadId)) {
                item.resolve({ kept: true });
                continue;
            }
            try {
                const extra = item.queued && await item.queued;
                if (extra) item.draftIds.push(extra.id);
                addBatch(item.target, item.draftIds);
                ready.push(item);
            } catch (error) {
                item.resolve({ failed: true, error });
            }
        }
        const moves = [...batches.values()].flatMap(({ target, ids }) => {
            const next = destinations.get(target.threadId);
            return !next || next.key === target.key ? [] : [{ target, next, ids }];
        });
        try {
            const origin = buffers[0]?.target ?? moves[0]?.target;
            if (origin) {
                await writeDrafts(origin, chat => {
                    for (const buffer of buffers) {
                        const key = buffer.target.key;
                        setFloorDrafts(chat, key, applyDraftEdits(chat.floorDrafts?.[key] ?? [], buffer));
                    }
                    for (const { target, next, ids } of moves) {
                        const drafts = chat.floorDrafts?.[target.key] ?? [];
                        const moved = drafts.filter(draft => ids.has(draft.id));
                        if (!moved.length) continue;
                        setFloorDrafts(chat, next.key, [...(chat.floorDrafts?.[next.key] ?? []), ...moved]);
                        setFloorDrafts(chat, target.key, drafts.filter(draft => !ids.has(draft.id)));
                    }
                });
            }
        } catch (error) {
            for (const item of ready) item.resolve({ failed: true, error });
            return;
        } finally {
            for (const buffer of buffers) buffer.saving = false;
        }
        for (const buffer of buffers) bufferedDrafts.delete(buffer);
        changed();
        for (const item of ready) {
            if (epoch !== viewEpoch) {
                item.resolve({ kept: true });
                continue;
            }
            try { item.resolve(await finishDrafts(item.threadId, destinations.get(item.target.threadId), item.draftIds)); }
            catch (error) { item.resolve({ failed: true, error }); }
        }
    }

    /** 正文里的手机消息（正则 21）直接落进本层：按楼内指纹去重，只写一次。 */
    async function importStory(items) {
        const s = scope({ floorIndex: status().latestIndex });
        if (!s || s.snapshot?.floorIndex !== s.index || gen || !patchFloorPhone(s.row.mes, null).ok) return 0;
        const id = 'story:regex21';
        const entries = readFloor(s.row)?.entries ?? [];
        const old = entries.find(e => e.id === id)?.messages ?? [];
        const comparable = list => JSON.stringify(list.map(({ createdAt, storyImportRef, ...m }) => m));
        if (!entries.some(e => e.id?.startsWith('story:r21-')) && comparable(old) === comparable(items)) return 0;
        const result = await session.commit(s.snapshot, { type: 'storyImport', entry: { id, messages: items } });
        if (!result.ok) return 0;
        changed();
        return items.length;
    }

    function groupOptions() {
        const loc = locate();
        if (!gateOf(loc)) return [];
        return Object.values(getBaseState(loc.chatId).contacts)
            .filter(c => isContactHomeChat(c, loc.chatId) || c.storyChats?.includes(String(loc.chatId)))
            .map(({ id, name, remark }) => ({ id, name, remark }));
    }

    async function createGroup({ name, memberIds } = {}) {
        const st = status();
        const loc = scope();
        if (!loc || !st.gated || st.readOnly || gen || pending) throw reject('请在可写的最新正文楼创建群聊');
        const label = String(name ?? '').trim();
        const ids = [...new Set(Array.isArray(memberIds) ? memberIds : [])];
        const allowed = new Set(groupOptions().map(c => c.id));
        if (!label || label.length > 40 || ids.length < 2 || ids.some(id => !allowed.has(id))) {
            throw reject('请填写群名，并选择至少两位本正文的联系人');
        }
        const group = { id: 'floor-group:' + uuid(), name: label, kind: 'group', participantIds: ids, visibility: 'group' };
        const result = await session.commit(loc.snapshot, { type: 'event', entry: { id: uuid(), events: [{ id: uuid(), group }] } });
        if (!result.ok) throw reject('群聊保存失败，请刷新后重试');
        changed();
        ctx.api?.syncStoryImports?.().catch(error => ctx.logger?.warn?.('[蓝图Live] 正文手机消息导入失败', error));
        return group;
    }

    const flushNow = () => draftFlush;

    async function editMemory(id, saveId, action, input) {
        kernel.guard();
        const loc = scope({ threadId: id });
        if (!loc || loc.group || loc.contact?.homeChat?.chatId !== saveId
            || !loc.snapshot || status().readOnly || gen || pending) throw reject('当前楼层的小本本只读');
        const before = floorMemory(session.read({ through: loc.snapshot.floorIndex }), [id, ...(id === loc.mainThreadId ? [loc.dmId] : [])]);
        const after = structuredClone(before);
        const at = clock.now();
        applyNotebookEdit(after, action, input, at, getSettings().notebook);
        const memory = { at };
        for (const key of ['relationNow', 'knowsUser', 'autoNotes']) {
            if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) memory[key] = after[key];
        }
        memory.noteChanges = after.notebook.filter(note => JSON.stringify(note) !==
            JSON.stringify(before.notebook.find(n => n.id === note.id)));
        if (Object.keys(memory).length === 2 && !memory.noteChanges.length) return;
        const result = await session.commit(loc.snapshot, { type: 'event', entry: {
            id: uuid(), events: [{ id: uuid(), threadId: id, memory }],
        } });
        if (!result.ok) throw reject(`小本本保存失败（${result.reason}）`);
        changed();
        bus.emit('notebook:changed', { contactId: id });
    }
    async function restoreSummary(expectedFloor) {
        kernel.guard();
        const loc = locate();
        const st = status();
        if (expectedFloor && ['chatId', 'floorIndex', 'swipeId', 'summaryVersion'].some(k => st[k] !== expectedFloor[k])) {
            throw reject('当前楼层、候选或手机摘要已变化，请重新确认');
        }
        if (!loc?.snapshot || !st.gated || !st.canRestoreSummary) throw reject('当前楼层没有可撤回的手机摘要');
        const result = await session.commit(loc.snapshot, null, { restore: true });
        if (!result.ok) throw reject(`摘要撤回失败（${result.reason}）`);
        changed();
    }

    // 后台结果要等手机上正在进行的回复写完，免得把它的快照顶掉。
    const waiters = [];
    function release() { for (const resolve of waiters.splice(0)) resolve(); }
    async function whenFree() {
        while (pending) await new Promise(resolve => waiters.push(resolve));
    }
    const busy = () => (gen ? '正文正在生成，请等本层落定后再操作手机' : pending ? '本楼手机正在处理上一项操作' : null);
    async function locked(task) {
        const controller = new AbortController();
        pending = controller;
        // 本层的旁支写入不该让等着用户确认的首轮发送失效。
        const ticket = largePromptConfirmation;
        const holds = () => ticket.row.mes === ticket.mes && (readFloor(ticket.row)?.version ?? 0) === ticket.version;
        const held = !!ticket && holds();
        try { return await task(); } finally {
            if (held && ticket === largePromptConfirmation) {
                Object.assign(ticket, { mes: ticket.row.mes, version: readFloor(ticket.row)?.version ?? 0 });
            }
            if (pending === controller) pending = null;
            release();
        }
    }
    const rollback = createFloorRollback({
        kernel, bus, session, status, scope, aliasOf, draftTargetAt, writeDrafts, setFloorDrafts, changed, busy, locked,
    });
    const feed = createFloorFeed({ kernel, host, store, session, status, storyTime, changed, locked, whenFree });
    const peek = createFloorPeek({ kernel, clock, store, session, feed, scope, storyTime, changed, locked, whenFree, offsetMinutes });
    const agreements = createFloorAgreements({ kernel, bus, clock, session, status, scope, aliasOf, storyTime, changed, busy, locked });

    /** 每一轮的用量记录：跟着选中的那组回复走，换一组就看那一组的。 */
    function sentRounds(threadId) {
        const loc = locate();
        if (!loc) return [];
        return loc.rows.slice(0, status().floorIndex + 1).flatMap(row => (readFloor(row)?.entries ?? [])
            .filter(entry => entry?.type === 'round' && aliasOf(loc, entry.input?.[0]?.threadId) === threadId)
            .map(entry => {
                const reply = entry.replies.find(item => item.id === entry.selectedReplyId);
                const ids = reply?.messages.map(m => m.id) ?? [];
                return { record: reply?.sent, msgIds: [...entry.input.map(m => m.id), ...ids], lastId: ids.at(-1) };
            }));
    }
    const rich = createFloorRich({ ctx, session, status, scope, aliasOf, toPhoneMessage, changed, busy, locked });

    return { sentRounds, agreements, feed, peek, seeRetraction: rich.seeRetraction, module, gate, overlay, editMemory, noteGeneration: onGenerationStart, adjustStory, storyTime, status, importStory,
        draftTarget: id => ctx.inStoryPhone() ? draftTarget(id) : null, assertDraftTarget, floorDrafts, queueFloorDraft, removeFloorDraft, sendDrafts, api: {
        view,
        status,
        storyTime,
        /** 回看某一楼（只读）；不传则回到最新楼。 */
        focus(index) {
            const loc = locate();
            if (loc && Number.isSafeInteger(index) && isStoryRow(loc.rows[index])) enteredChat = loc.chatId;
            const next = loc && Number.isSafeInteger(index) && index < loc.latest && isStoryRow(loc.rows[index]) ? index : null;
            if (next !== focus) largePromptConfirmation = null;
            focus = next;
            changed();
            return status();
        },
        send: (args = {}) => perform(args, 'send'),
        regenerate: (args = {}) => perform(args, 'regenerate'),
        selectReply: (args = {}) => perform(args, 'selectReply'),
        sendDrafts: args => sendDrafts(args), ...rich.api, flushNow, groupOptions, createGroup, restoreSummary, ...rollback,
    } };
}
