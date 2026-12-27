import { parseMeowFM } from '../../memory/context-reader.js';
import { STAGE_KEY, stageItems } from '../../memory/stage-format.js';
import { novelDisplay, splitNovel } from '../../memory/novel-format.js';
import { automaticOpening, MARK, trimmed } from './meet-shared.js';

export function createTurnView({ st, state }, { rows }) {
    function capsuleOf(row) {
        const fm = parseMeowFM(trimmed(row.mes));
        return trimmed(row.extra?.blueprintLiveMeetCapsule ?? fm?.plot ?? fm?.scene ?? '');
    }

    /** 正文过一遍用户自己的正则；附加块另放，界面默认收着。 */
    async function novel(mes) {
        const { body, extras } = splitNovel(mes);
        return { display: novelDisplay(body, await st.display(body)), ...(extras.length && { extras }) };
    }

    async function segment(index, source = rows()) {
        const row = source[index];
        const user = source[index - 1]?.is_user && index > state.session.start ? source[index - 1] : undefined;
        const swipeId = row.swipe_id ?? 0;
        const stage = !!row.extra?.[STAGE_KEY];
        return {
            kind: stage ? 'stage' : 'novel', ...(stage && { stage: { user: automaticOpening(user) ? [] : stageItems(user), reply: stageItems(row) } }),
            floor: index, userIndex: index - 1, userText: user?.extra?.blueprintLiveMeetText ?? user?.mes ?? '',
            ...await novel(row.mes), capsule: capsuleOf(row),
            swipeId, swipeCount: row.swipes?.length ?? 1,
        };
    }

    async function segmentWithCandidates(index, source = rows()) {
        const row = source[index];
        const result = await segment(index, source);
        const candidates = await Promise.all((row.swipes ?? [row.mes]).map(async (mes, swipeId) => {
            const extra = swipeId === result.swipeId ? row.extra : row.swipe_info?.[swipeId]?.extra;
            const candidate = { mes, extra };
            return { swipeId, ...await novel(mes), capsule: capsuleOf(candidate),
                ...(extra?.[STAGE_KEY] && { stage: { user: result.stage?.user ?? [], reply: stageItems(candidate) } }) };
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
