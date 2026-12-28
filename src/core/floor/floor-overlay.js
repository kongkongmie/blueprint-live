import { floorFaces } from '../avatar/floor.js';
import { floorOwn } from '../own/floor.js';
import { lazyCopy } from '../lazy-view.js';
import { floorMemory } from '../../memory/floor-record.js';
import { createThread } from '../../storage/schema.js';
import { applyAgreements } from '../floor-agreements.js';
import { groupsFrom } from '../floor-groups.js';

export function createFloorOverlay(floor, position, { toPhoneMessage }, drafts, feed, bond) {
    const { session, state } = floor;
    const { status, locate, aliasOf } = position;
    const { floorDrafts, draftTargetAt } = drafts;

    /** 把当前楼层路径叠到手机状态上：消息只来自路径，忙线与主动消息一律关闭。 */
    function overlay(base, chatId) {
        const st = status(base);
        if (!st.active || String(chatId) !== String(st.chatId) || !st.gated) return base;
        const loc = locate(base);
        const replay = session.read({ through: st.floorIndex, limit: 0 });
        const mine = replay.messages.filter(m => aliasOf(loc, m.threadId) === loc.thread.id).map(m => toPhoneMessage(m, loc));
        const id = loc.thread.id;
        const draftsAt = tid => floorDrafts(draftTargetAt(loc, st.floorIndex, tid, st.historical ? null : state.gen));
        const threads = Object.assign(lazyCopy(base.threads), { [id]: { ...(base.threads[id] ?? createThread(id)), ...floorMemory(replay, [id, loc.dmId]), recalled: [], recallTrace: null, hotMessages: mine, draftMessages: draftsAt(id), unreadCount: 0, pendingTurn: null } });
        const contacts = Object.assign(lazyCopy(base.contacts), { [id]: base.contacts[id].presence === 'meeting' ? base.contacts[id] : { ...base.contacts[id], presence: 'online' } });
        const groups = groupsFrom(replay);
        for (const tid of st.threadIds) {
            if (tid === id || tid === loc.dmId) continue;
            const group = groups[tid];
            if (group) contacts[tid] = { ...group, source: 'floor_group', pinned: !!base.appData?.floorGroupPins?.[tid], presence: 'online' };
            threads[tid] = {
                ...(base.threads[tid] ?? createThread(tid)), ...(group ?? {}),
                ...(!group && { ...floorMemory(replay, [tid]), recalled: [], recallTrace: null }),
                hotMessages: replay.messages.filter(m => aliasOf(loc, m.threadId) === tid).map(m => toPhoneMessage(m, loc)),
                draftMessages: draftsAt(tid),
                unreadCount: 0, pendingTurn: null,
            };
        }
        for (const gone of Object.keys(loc.merged)) { delete contacts[gone]; delete threads[gone]; }
        const bonds = bond.read(loc, st.floorIndex, replay.events);
        for (const tid of st.threadIds) {
            if (!threads[tid]) continue;
            delete threads[tid].bondSince;
            threads[tid].bond = bonds.get(tid);
        }
        const { list: agreements } = applyAgreements(replay.events, tid => aliasOf(loc, tid));
        const view = floorOwn(floorFaces(Object.assign(lazyCopy(base), { contacts }), replay, loc, aliasOf, st.threadIds), replay, loc, aliasOf, st.threadIds);
        return Object.assign(view, { threads, agreements, feed: feed.view(replay.events, chatId), groups: { ...base.groups, ...groups }, routineEnabled: false, floor: st });
    }

    return { overlay };
}
