import { stripThinking, tokenize } from './output-protocol.js';
import { isHalfTitle, isMarkTitle, wholeTitle } from './reply-blocks.js';
// 电话那头的一轮回复 → { lines:[{who:'ta'|'env', text}], summary, declined, hungUp }。纯函数。
// 看不见的（星号心声）丢掉；替用户说的从那里截断；返回纯文字，界面自行转义。

const SIGNAL = /^[（(【\[]?\s*(没接|未接(?:来电|來電)?|无人接听|挂断|已挂断|挂断电话)\s*[)）】\]]?[。.]?$/;
const CALL_MARK = /^(?:语音|視頻|视频|語音)?(?:通话|通話|电话|電話|打電話)\s*(?:中|开始|開始|结束|結束|\d[\d\s:：分秒小时時]*)?$/;
const DURATION = /^\s*通[话話]\s+\d+(?:分(?:\d+秒)?|秒)\s*$/;
const NAMED = /^[【\[]?([\p{L}\p{N}·]{1,24})[】\]]?\s*[:：]\s*(.+)$/u;
const BLOCKS = /<(meow_FM|status|status_bar|statusbar|状态栏)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const unquote = text => text.replace(/^[「“"『]([^「」“”"『』]*)[」”"』]$/, '$1').trim();

/** 一行里的括号是动静，其余是说出口的话。漏写右括号按到行尾算。 */
function split(line) {
    return line.split(/([（(][^（()）]*(?:[)）]|$))/).flatMap(part => {
        const env = /^[（(]/.test(part);
        const text = env ? part.replace(/^[（(]|[)）]$/g, '').trim() : unquote(part.trim());
        return text && /[\p{L}\p{N}…—]/u.test(text) ? [{ who: env ? 'env' : 'ta', text }] : [];
    });
}

export function parseCallReply(raw, { speaker = '', selfNames = [] } = {}) {
    const out = { lines: [], summary: '', declined: false, hungUp: false };
    const mine = new Set(['你', '我', '用户', ...selfNames].filter(name => name && name !== speaker));
    const isMark = line => { const title = wholeTitle(line); return DURATION.test(line) || !!title && (title === speaker || CALL_MARK.test(title) || isMarkTitle(title)); };
    const words = stripThinking(raw).replace(BLOCKS, '').split(/\r?\n/).filter((line, i, all) => !isMark(line) && !(i === all.length - 1 && isHalfTitle(line, speaker))).join('\n');
    for (const { keyword, body } of tokenize(words, 'stage', { speaker })) {
        if (keyword === '摘要') { out.summary = body.replace(/[*＊]/g, '').trim().slice(0, 200); continue; }
        if (keyword || !body || out.hungUp || out.cut) continue;
        const line = body.replace(/[*＊][^*＊]*(?:[*＊]|$)/g, '').replace(/^[>＞]\s*/, '').trim();
        const signal = SIGNAL.exec(line)?.[1];
        if (signal) {
            if (/挂断/.test(signal)) out.hungUp = true;
            else if (!out.lines.some(item => item.who === 'ta')) out.declined = true;
            continue;
        }
        if (mine.has(wholeTitle(line))) { out.cut = true; continue; }
        const named = NAMED.exec(line);
        if (named && mine.has(named[1])) { out.cut = true; continue; }
        out.lines.push(...split(named?.[1] === speaker ? named[2] : line));
    }
    delete out.cut;
    if (out.lines.some(item => item.who === 'ta')) out.declined = false;
    return out;
}

/** 存档和给模型看的写法。user 说的带名字，动静用括号。 */
export const callLines = (lines, { charName, userLabel }) => (lines ?? []).map(({ who, text }) =>
    who === 'env' ? `（${text}）` : `${who === 'me' ? userLabel : charName}：${text}`);

export function callDuration(ms) {
    const s = Math.max(1, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    return [h && h + '小时', m && m + '分', (s % 60 || s < 60) && s % 60 + '秒'].filter(Boolean).join('');
}
