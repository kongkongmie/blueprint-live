import { parseMeowFM } from '../../memory/context-reader.js';
import { STAGE_KEY, stageItems } from '../../memory/stage-format.js';
import { MARK, trimmed, clean } from './meet-shared.js';

export function createTurnView({ st, state }, { rows }) {
    function capsuleOf(row) {
        const fm = parseMeowFM(trimmed(row.mes));
        return trimmed(row.extra?.blueprintLiveMeetCapsule ?? fm?.plot ?? fm?.scene ?? '');
    }

    async function segment(index, source = rows()) {
        const row = source[index];
        const user = source[index - 1];
        const swipeId = row.swipe_id ?? 0;
        const stage = !!row.extra?.[STAGE_KEY];
        return {
            kind: stage ? 'stage' : 'novel', ...(stage && { stage: { user: stageItems(user), reply: stageItems(row) } }),
            floor: index, userIndex: index - 1, userText: user?.extra?.blueprintLiveMeetText ?? user?.mes ?? '',
            display: await st.display(clean(row.mes)), capsule: capsuleOf(row),
            swipeId, swipeCount: row.swipes?.length ?? 1,
        };
    }

    async function segmentWithCandidates(index, source = rows()) {
        const row = source[index];
        const result = await segment(index, source);
        const candidates = await Promise.all((row.swipes ?? [row.mes]).map(async (mes, swipeId) => {
            const extra = swipeId === result.swipeId ? row.extra : row.swipe_info?.[swipeId]?.extra;
            const candidate = { mes, extra };
            return { swipeId, display: await st.display(clean(mes)), capsule: capsuleOf(candidate),
                ...(extra?.[STAGE_KEY] && { stage: { user: stageItems(source[index - 1]), reply: stageItems(candidate) } }) };
        }));
        return { ...result, candidates };
    }

    async function collect(includeCandidates = false) {
        return Promise.all(rows().flatMap((row, index) =>
            index >= state.session.start && row.extra?.[MARK]?.role === 'reply'
                ? [includeCandidates ? segmentWithCandidates(index) : segment(index)] : []));
    }

    return { capsuleOf, segment, collect };
}
