// 开场引导句撤回：正文没写出来（生成失败 / 被中止 / 超时）时，只删本次写入的那一条引导用户楼。
// 纯函数，便于不用酒馆就测。双重核对：①楼层 id（MESSAGE_SENT 事件给的下标）②内容；
// 再加两道保险：必须是本次发送之后才出现的楼（下标 >= 发送前楼数），且它后面没有任何 AI 楼（有 AI 楼说明正文其实写了东西，不删）。

/**
 * @returns {{ index: number } | { index: -1, reason: string }}
 */
export function findGuideFloor(chat, { before, line, sentIdx = null }) {
    const list = chat ?? [];
    const want = String(line ?? '').trim();
    if (!want) return { index: -1, reason: 'no_guide' };
    const isMine = m => !!m && m.is_user === true && String(m.mes ?? '').trim() === want;
    let index = -1;
    if (Number.isInteger(sentIdx)) {
        if (sentIdx < before) return { index: -1, reason: 'before_send' };
        if (!isMine(list[sentIdx])) return { index: -1, reason: 'mismatch' }; // id 对不上内容：宁可不删
        index = sentIdx;
    } else {
        for (let i = before; i < list.length; i++) if (isMine(list[i])) { index = i; break; }
        if (index < 0) return { index: -1, reason: 'not_found' };
    }
    for (let i = index + 1; i < list.length; i++) if (list[i] && !list[i].is_user && !list[i].is_system) return { index: -1, reason: 'story_written' };
    return { index };
}

export function isStoryGuide(row) {
    return row?.is_user === true && typeof row.extra?.blueprintLiveStoryGuide === 'string'
        && row.mes === row.extra.blueprintLiveStoryGuide;
}
