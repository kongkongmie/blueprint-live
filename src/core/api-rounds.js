// 「这一轮」：长按某条消息，看它那一轮带了多少 token、想起了什么。记录在 memory/round-record.js 里生成。
import { describeRound } from '../memory/round-record.js';

export function createRoundsApi({ store, getComposedState, floorGate, getFloor }) {
    const floorRounds = threadId => (floorGate(threadId) ? getFloor()?.sentRounds(threadId) ?? [] : null);
    return {
        /** 这条消息所在的那一轮；没留记录就是 null。 */
        of(threadId, msgId) {
            const inFloor = floorRounds(threadId);
            if (inFloor) {
                const hit = inFloor.find(round => round.msgIds.includes(msgId));
                return hit?.record ? describeRound(hit.record) : null;
            }
            const thread = getComposedState().threads[threadId];
            const turnId = thread?.hotMessages.find(m => m.id === msgId)?.turnId;
            const record = turnId && thread.rounds?.find(row => row.id === turnId);
            return record ? describeRound(record) : null;
        },
        /** 每一轮最后一条回信 → 用量，画在气泡下面。 */
        marks(threadId) {
            const inFloor = floorRounds(threadId);
            const brief = record => { const { input, output, exact, recall } = describeRound(record); return { input, output, exact, recall: recall.length }; };
            if (inFloor) return Object.fromEntries(inFloor.filter(r => r.record && r.lastId).map(r => [r.lastId, brief(r.record)]));
            const thread = store.getPhoneState()?.threads?.[threadId];
            const rounds = new Map((thread?.rounds ?? []).map(row => [row.id, row]));
            const last = new Map();
            if (rounds.size) for (const m of thread.hotMessages) if (m.from !== 'me' && rounds.has(m.turnId)) last.set(m.turnId, m.id);
            return Object.fromEntries([...last].map(([turnId, msgId]) => [msgId, brief(rounds.get(turnId))]));
        },
    };
}
