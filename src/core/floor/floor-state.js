import { patchFloorPhone, readFloorPhone } from '../../memory/floor-phone.js';
import { readStoryContext } from '../../memory/context-reader.js';
import { clockText } from '../../memory/relative-time.js';
import { resolveFloorTime } from '../../memory/floor-time.js';
import { isContactHomeChat, isStoryLinkedPhone } from '../state-view.js';
import { mergedPeople } from '../../memory/story-names.js';
import { isGreetingRow, readFloor } from '../../storage/floor-replay.js';
import { groupsFrom } from '../floor-groups.js';
import { LOCK_NOTES, lockReason } from './floor-lock.js';

import { storyChatKey } from '../story-chat-key.js';

export const isStoryRow = row => row && !row.is_user && !row.is_system && row.extra?.type !== 'narrator' && !isGreetingRow(row);
export const roundsOf = row => readFloor(row)?.entries.filter(e => e.type === 'round').length ?? 0;

export function createFloorState(floor) {
    const { ctx, host, kernel, getBaseState, clock, offsetMinutes, session, state, changed } = floor;

    // 认人只看存档原件，不为了几个编号把每个联系人都复制一份。
    const findIds = (contacts, match) => {
        const saved = (ctx.store?.story ?? ctx.store)?.getPhoneState?.()?.contacts ?? {};
        return Object.keys(contacts).filter(id => match(saved[id] ?? contacts[id]));
    };
    const latestStory = rows => rows.findLastIndex(row => isStoryRow(row) && !row.is_hidden && !row.extra?.isHidden);

    /** 当前聊天里的同层环境；不是角色单聊或没有角色楼时为 null。 */
    function locate(base = null) {
        if (!ctx.isStoryChat() || !kernel.isEnabled()) return null;
        const home = host.getHomeChatRef?.();
        const raw = host.getCardRawSources?.();
        const name = raw?.charName || home?.charName;
        const chatId = host.getChatId();
        if (!name || home?.isGroup || raw?.isGroup || chatId == null || chatId === '') return null;
        let rows = host.getChat();
        if (!Array.isArray(rows)) return null;
        const snapshot = session.current();
        const latest = state.gen ? state.gen.baseIndex : snapshot?.floorIndex ?? latestStory(rows);
        // 重新生成会先删掉旧楼，新楼出来前手机仍停在这一楼等着，不能掉回同层以外的手机。
        if (state.gen?.row && rows.length === latest) rows = [...rows, state.gen.row];
        if (!Number.isSafeInteger(latest) || latest < 0 || !isStoryRow(rows[latest])) return null;
        const avatar = raw?.avatar || home?.avatar || '';
        const dmId = 'dm:' + (avatar || name);
        const view = base ?? getBaseState(chatId);
        const contact = view.contacts[findIds(view.contacts, c =>
            c.personaSource !== 'phone' && c.source !== 'story_anchor' && c.name === name && isContactHomeChat(c, chatId)
            && (!avatar || !c.homeChat?.avatar || c.homeChat.avatar === avatar))[0]];
        const thread = { id: contact?.id ?? dmId, name, kind: 'dm', avatar: host.getCharAvatar?.(name, avatar) ?? '' };
        const merged = mergedPeople(view.appData?.storyNames, storyChatKey(home));
        return { rows, chatId, snapshot, latest, raw, home, thread, dmId, contact, name, merged };
    }
    // 正文里先当陌生人收下、后来认出是谁的，旧消息读出来就归到正主名下，不改楼层里的记录
    const aliasOf = (loc, id) => { const to = loc.merged?.[id] ?? id; return to === loc.dmId ? (loc.mainThreadId ?? loc.thread.id) : to; };
    const groupsAt = index => groupsFrom(session.read({ through: index, limit: 0 }));
    const idsAt = (loc, index) => {
        const { contacts, appData } = getBaseState(loc.chatId);
        const named = Object.values(appData?.storyNames ?? {}).map(n => n.of).filter(id => Object.hasOwn(contacts, id));
        const linked = findIds(contacts, c => (c.source === 'story_anchor' && isContactHomeChat(c, loc.home)) || isStoryLinkedPhone(c, loc.home));
        return [...new Set([loc.thread.id, loc.dmId, ...Object.keys(groupsAt(index)), ...named, ...linked])].filter(id => !loc.merged?.[id]);
    };
    const nativeGroup = () => !!(host.getHomeChatRef?.()?.isGroup || host.getCardRawSources?.()?.isGroup);
    function viewIndexOf(loc) {
        return focusHolds(loc) ? state.focus.index : loc.latest;
    }
    // 回看只在「当时的最新楼」还是最新时算数：正文写了新楼，或那几楼被删、被换掉，就回到最新楼。
    function focusHolds({ rows, latest }) {
        const { index, row, latestRow } = state.focus ?? {};
        return !!row && index < latest && rows[index] === row && rows[latest] === latestRow && isStoryRow(row);
    }
    /** 失效的回看当场清掉，免得删楼以后又跳回去。 */
    function settleFocus() {
        const loc = state.focus && locate();
        if (loc && !focusHolds(loc)) state.focus = null;
    }

    /** 同层状态：界面据此显示「同层 · N 楼」、只读提示和生成中提示。 */
    function status(base = null) {
        const loc = locate(base);
        if (!loc) {
            const loading = kernel.isEnabled() && ctx.isStoryChat() && !!host.chatLoading?.();
            return { active: false, enabled: kernel.isEnabled(), unsupportedGroup: kernel.isEnabled() && nativeGroup(), reason: loading ? 'loading' : null, note: loading ? LOCK_NOTES.loading : '' };
        }
        const index = viewIndexOf(loc);
        const row = loc.rows[index];
        const historical = index !== loc.latest;
        const summaryOk = patchFloorPhone(row.mes, null).ok;
        const reason = lockReason(row, { historical, snapshot: loc.snapshot, index });
        const writable = !reason;
        if (reason && reason !== 'historical' && !state.gen) state.lastLock = reason;
        const floor = readFloor(row);
        const original = floor?.originalSummary;
        const canRestoreSummary = writable && !state.gen && !state.pending && typeof original === 'string'
            && readFloorPhone(row.mes) !== readFloorPhone('<meow_FM>' + original + '</meow_FM>');
        return {
            active: true, chatId: loc.chatId, floorIndex: index, latestIndex: loc.latest, swipeId: row.swipe_id ?? null,
            historical, generating: !!state.gen, readOnly: !writable && !state.gen, reason, note: LOCK_NOTES[reason] ?? '', summaryOk,
            canRestoreSummary, summaryVersion: floor?.version ?? 0,
            canUndoRollback: writable && !state.gen && !state.pending && !!floor?.rolledBack && floor.rolledBack.version === floor.version,
            label: `同层 · ${index} 楼`, threadId: loc.thread.id, contactId: loc.contact?.id ?? null, deferred: state.deferred.length,
            gated: gateOf(loc), threadIds: idsAt(loc, index),
        };
    }
    // 从未点过楼层入口的聊天，按已有摘要 / 路径判断要不要接管。
    const hasFloorData = (rows, index) => rows.slice(0, index + 1).some(row => readFloor(row));
    function gateOf(loc, threadId = null) {
        if (!loc?.contact) return false;
        if (threadId != null && !idsAt(loc, viewIndexOf(loc)).includes(threadId)) return false;
        if (state.enteredChat && state.enteredChat === storyChatKey(loc.home)) return true;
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

    return {
        latestStory, locate, settleFocus, aliasOf, groupsAt, idsAt, nativeGroup, viewIndexOf, status, gateOf, gate, scope, storyAt, timeAt, storyTime, adjustStory,
        /** 酒馆把这一楼当 AI 楼画出来时，要不要给它放手机入口。 */
        hasPhone: index => !isGreetingRow(host.getChat()?.[index]),
        /** 隐藏、恢复楼层时酒馆不发事件，由看着页面的一方来通知重画。 */
        refresh: () => changed(),
        /** 给诊断：现在锁没锁、上一次是为什么锁的（只有原因代号）。 */
        lockInfo() {
            const st = status();
            return { active: st.active, generating: !!st.generating, reason: st.reason, last: state.lastLock };
        },
        /** 回看某一楼（只读）；不传则回到最新楼。 */
        focus(index) {
            const loc = locate();
            if (loc && Number.isSafeInteger(index) && isStoryRow(loc.rows[index])) state.enteredChat = storyChatKey(loc.home);
            const next = loc && Number.isSafeInteger(index) && index < loc.latest && isStoryRow(loc.rows[index]) ? index : null;
            if (next !== (state.focus?.index ?? null)) state.largePromptConfirmation = null;
            state.focus = next == null ? null : { index: next, row: loc.rows[next], latestRow: loc.rows[loc.latest] };
            changed();
            return status();
        },
    };
}
