import { lastFloorEntry, readFloor } from '../../storage/floor-replay.js';

const publicMessage = ({ id, threadId, from, text, kind, speaker, roundId }) =>
    ({ id, threadId, from, text, kind, speaker, roundId });

export function createFloorView(floor, position) {
    const { session, ctx } = floor;
    const { locate, aliasOf, groupsAt, status, scope, timeAt } = position;

    function toPhoneMessage(m, loc) {
        const mine = m.from === 'me';
        return {
            ...m, from: mine ? 'me' : aliasOf(loc, m.from === 'peer' ? m.threadId : m.from), threadId: aliasOf(loc, m.threadId),
            createdAt: m.createdAt ?? 0, displayTime: m.displayTime ?? '', deliveryState: m.deliveryState ?? 'sent',
            visibility: m.visibility ?? 'private', markedForStory: false, origin: m.origin ?? 'live', seenByPeer: m.seenByPeer ?? true,
        };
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
        const main = { ...(s.mainThreadId === thread.id ? thread : locate().thread) };
        if (index === st.floorIndex && st.gated) main.avatar = ctx.getComposedState(chatId).contacts[main.id]?.avatar || main.avatar;
        return {
            chatId, floorIndex: index, swipeId: row.swipe_id ?? null,
            readOnly: st.floorIndex !== index || st.readOnly,
            time: timeAt(rows, index).text,
            threads: [main, ...Object.values(groupsAt(index))], threadId: thread.id,
            messages: replay.messages.filter(m => !m.displayHidden && aliasOf(s, m.threadId) === thread.id).map(m => publicMessage({ ...m, threadId: thread.id })), lastRound,
            hiddenIds: replay.messages.filter(m => m.displayHidden && aliasOf(s, m.threadId) === thread.id).map(m => m.id),
        };
    }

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

    return { toPhoneMessage, view, sentRounds };
}
