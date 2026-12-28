import { isPlotBlock, resolveNovelBlocks } from '../../memory/novel-blocks.js';
import { parseMeowFM } from '../../memory/context-reader.js';
import { STAGE_KEY, stageItems } from '../../memory/stage-format.js';
import { novelDisplay, novelPages, splitNovel } from '../../memory/novel-format.js';
import { automaticOpening, MARK, trimmed } from './meet-shared.js';

// 喵喵的读取函数会迁移历史。这里只查当前候选对应的账本和镜像。
export function imageUrl(row, { swipeId, bodyIndex, prompt }) {
    const slot = `body:${bodyIndex}:${prompt}`, key = `${swipeId}:${slot}`;
    const url = row?.miao_nai_image_swipes?.[swipeId]?.[slot]?.url
        || row?.extra?.miao_nai_image?.[key]?.url || row?.swipe_info?.[swipeId]?.extra?.miao_nai_image?.[key]?.url;
    return /^(?:\/(?!\/)|https?:\/\/|blob:|data:image\/(?:png|webp|jpeg|gif);base64,)/i.test(url) ? url : '';
}

export function createTurnView({ st, state }, { rows }) {
    function capsuleOf(row) {
        const fm = parseMeowFM(trimmed(row.mes));
        return trimmed(row.extra?.blueprintLiveMeetCapsule ?? fm?.plot ?? fm?.scene ?? '');
    }

    // 网页只在阅读时生成，避免把整套预设脚本写入存档和跨窗口通知。
    async function pages({ sessionId, floor, swipeId }) {
        if (!state.session?.chatKey || sessionId !== state.session.sessionId) return [];
        const source = rows(), row = source[floor];
        if (!row || (row.swipe_id ?? 0) !== swipeId || row.extra?.[MARK]?.role !== 'reply') return [];
        const depth = source.slice(floor + 1).filter(x => !x.is_system).length;
        const { getRegexedString, regex_placement } = await import('/scripts/extensions/regex/engine.js');
        return novelPages(row.mes, text => getRegexedString(text, regex_placement.AI_OUTPUT, { isMarkdown: true, depth }));
    }
    function image(key) {
        if (!state.session || key.sessionId !== state.session.sessionId) return '';
        const row = rows()[key.floor];
        return row?.extra?.[MARK]?.role === 'reply' ? imageUrl(row, key) : '';
    }
    async function novel(mes, row, swipeId, source, floor) {
        const parts = [];
        const { body, extras } = splitNovel(mes, parts);
        for (const part of parts) {
            if (part.prompt) part.url = imageUrl(row, { ...part, swipeId });
            else if (!part.tag) part.text = novelDisplay(part.text, await st.display(part.text));
        }
        if (extras.length) return { display: body, parts: parts.some(part => isPlotBlock(part.tag))
            ? resolveNovelBlocks(parts, source.slice(0, floor)) : parts };
        return { display: novelDisplay(body, await st.display(body)) };
    }

    async function segment(index, source = rows()) {
        const row = source[index];
        const user = source[index - 1]?.is_user && index > state.session.start ? source[index - 1] : undefined;
        const swipeId = row.swipe_id ?? 0;
        const stage = !!row.extra?.[STAGE_KEY];
        return {
            kind: stage ? 'stage' : 'novel', ...(stage && { stage: { user: automaticOpening(user) ? [] : stageItems(user), reply: stageItems(row) } }),
            floor: index, userIndex: index - 1, userText: user?.extra?.blueprintLiveMeetText ?? user?.mes ?? '',
            ...await novel(row.mes, row, swipeId, source, index), capsule: capsuleOf(row),
            swipeId, swipeCount: row.swipes?.length ?? 1,
        };
    }

    async function segmentWithCandidates(index, source = rows()) {
        const row = source[index];
        const result = await segment(index, source);
        const candidates = await Promise.all((row.swipes ?? [row.mes]).map(async (mes, swipeId) => {
            const extra = swipeId === result.swipeId ? row.extra : row.swipe_info?.[swipeId]?.extra;
            const candidate = { mes, extra };
            return { swipeId, ...await novel(mes, row, swipeId, source, index), capsule: capsuleOf(candidate),
                ...(extra?.[STAGE_KEY] && { stage: { user: result.stage?.user ?? [], reply: stageItems(candidate) } }) };
        }));
        return { ...result, candidates };
    }

    async function collect(includeCandidates = false) {
        return Promise.all(rows().flatMap((row, index) =>
            index >= state.session.start && row.extra?.[MARK]?.role === 'reply'
                ? [includeCandidates ? segmentWithCandidates(index) : segment(index)] : []));
    }

    return { image, pages, capsuleOf, segment, collect };
}
