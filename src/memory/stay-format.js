// 一起待着的整段稿子：模型一次写完 → { beats:[{at, kind:'say'|'do', text}], end, early, pokes }，at 是从开始算起的毫秒。纯函数。
// 每行都要有行首关键词；认不出的行丢掉，没写时刻的按前后均匀摊开，写超了整体压回这一段里。
import { stripThinking } from './output-protocol.js';

export const STAY_KINDS = Object.freeze({ work: '工作', study: '学习', read: '看书', tidy: '收拾', sleep: '睡前', any: '随便' });
export const STAY_MINUTES = Object.freeze([15, 25, 45, 60]);
export const MINUTE = 60_000;
const GAP = 20_000; // 两句话至少隔这么久

const LINE = /^(?:(在做|说|最后|结束|先走|戳)\s*)?(?:第?\s*(\d{1,3}(?:\.\d+)?)(?:[:：](\d{2}))?\s*(分钟?)?\s*)?[:：|｜]\s*(.+)$/;
const NAMED = /^[【\[]?([\p{L}\p{N}·]{1,24})[】\]]?\s*[:：]\s*(.+)$/u;
const bare = line => line.replace(/^(?:[-+*•·]\s+|\d+[.)、]\s+)+/, '').replace(/[*＊_`]{1,2}/g, '')
    .replace(/^[\[［【]\s*([^\]］】]{1,14})\s*[\]］】]\s*[:：]?\s*/, '$1：').trim();
const unquote = text => text.replace(/^[「“"『]([^「」“”"『』]*)[」”"』]$/, '$1').trim();

function place(rows, total) {
    const top = Math.max(0, ...rows.map(row => row.at ?? 0));
    if (top >= total) for (const row of rows) if (row.at != null) row.at *= total * 0.94 / top;
    for (let i = 0; i < rows.length; i++) {
        if (rows[i].at != null) continue;
        let end = i;
        while (end < rows.length && rows[end].at == null) end++;
        const from = rows[i - 1]?.at ?? 0, to = Math.max(from, rows[end]?.at ?? total), step = (to - from) / (end - i + 1);
        for (let n = i; n < end; n++) rows[n].at = from + step * (n - i + 1);
    }
    rows.sort((a, b) => a.at - b.at);
    let last = -GAP / 2;
    for (const row of rows) {
        row.at = Math.round(row.kind === 'say' ? Math.max(row.at, last + GAP) : row.at);
        if (row.kind === 'say') last = row.at;
    }
    return rows.filter(row => row.at < total).sort((a, b) => a.at - b.at);
}

export function parseStay(raw, { minutes, speaker = '', selfNames = [] }) {
    const out = { beats: [], end: '', early: '', pokes: [] };
    const mine = new Set(['你', '我', '用户', ...selfNames].filter(name => name && name !== speaker));
    for (const source of stripThinking(raw).split(/\r?\n/)) {
        const hit = LINE.exec(bare(source.trim()));
        if (!hit || !hit[1] && !hit[4]) continue;
        const [, key = '说', minute, second] = hit;
        const named = NAMED.exec(hit[5]);
        if (named && mine.has(named[1])) continue;
        const text = unquote((named?.[1] === speaker && speaker ? named[2] : hit[5]).trim()).slice(0, 300);
        if (!/[\p{L}\p{N}…]/u.test(text)) continue;
        if (key === '戳') { if (!out.pokes.includes(text)) out.pokes.push(text); }
        else if (key === '最后' || key === '结束') out.end = text;
        else if (key === '先走') out.early = text;
        else out.beats.push({ at: minute == null ? null : (Number(minute) + Number(second ?? 0) / 60) * MINUTE, kind: key === '说' ? 'say' : 'do', text });
    }
    out.beats = place(out.beats, minutes * MINUTE);
    return out;
}

/** 走了多久。暂停的时间不算，最多到整段。 */
export const stayElapsed = (stay, now) => Math.max(0, Math.min(stay.minutes * MINUTE, (stay.pausedAt || now) - stay.startedAt - (stay.pausedMs || 0)));
export const latest = (beats, kind, elapsed) => beats.findLastIndex(beat => beat.kind === kind && beat.at <= elapsed);
export const stayTime = ms => `${Math.max(1, Math.round(ms / MINUTE))} 分钟`;

/** 记录写成一句话：聊天、见面、打电话的提示词都读这一句。 */
export function describeStay({ what, goal, minutes, duration, full, doing, last }) {
    return `隔着手机连线，一起待了 ${duration}（${[STAY_KINDS[what] ?? STAY_KINDS.any, goal && `想弄完「${goal}」`,
        full ? '待满了' : `说好 ${minutes} 分钟，提前结束`, doing && `对方那边：${doing}`, last && `对方最后说：${last}`].filter(Boolean).join('；')}）`;
}
