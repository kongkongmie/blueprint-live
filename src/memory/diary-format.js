// 交换日记：模型写回来的批注和一页怎么拆，批注怎么贴回原句。纯函数，返回纯文字，界面自行转义。
import { stripThinking } from './output-protocol.js';

const MAX_NOTES = 8;
const BLOCKS = /<(meow_FM|status|status_bar|statusbar|状态栏)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const NOTE = /^(?:[-*•]\s*|\d+[.、)]\s*)?(?:\*\*)?[[［【]?\s*批注\s*\d*\s*[\]］】]?(?:\*\*)?\s*(.*)$/;
const PAIRS = [['「', '」'], ['『', '』'], ['“', '”'], ['"', '"'], ['‘', '’']];
const cut = (text, max) => { const chars = [...String(text ?? '').trim()]; return chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join(''); };

/** 「原句」：话。原句里自己带引号、带冒号都认；只有原句时话留空，等下一行。 */
function splitNote(rest) {
    for (const [open, close] of PAIRS) {
        if (!rest.startsWith(open)) continue;
        const found = [...rest.matchAll(new RegExp(close + '\\s*[:：]\\s*', 'g'))].find(match => match.index > 0);
        if (found) return { quote: rest.slice(1, found.index), text: rest.slice(found.index + found[0].length) };
        const end = rest.lastIndexOf(close);
        if (end > 0) return { quote: rest.slice(1, end), text: rest.slice(end + 1).replace(/^\s*[:：]?\s*/, '') };
    }
    const colon = /^([^:：]*)[:：]\s*(.*)$/.exec(rest);
    return colon ? { quote: colon[1], text: colon[2] } : null;
}

/** → { notes:[{quote,text}], reply:{ text, mood?, weather? } | null }。认不出的行都算 TA 那一页的正文。 */
export function parseDiary(raw) {
    const notes = [], body = [], extra = {};
    let waiting = null;
    for (const source of stripThinking(raw).replace(BLOCKS, '').split(/\r?\n/)) {
        const line = source.replace(/^\s*\[LOAD:\]\s*/i, '').trim();
        if (!line || /^(?:```|-{3,}$|#{1,6}(?:\s|$))/.test(line)) continue;
        const hit = NOTE.exec(line), note = hit && splitNote(hit[1].trim());
        if (note) {
            waiting = { quote: cut(note.quote, 200), text: cut(note.text, 160) };
            notes.push(waiting);
            if (waiting.text) waiting = null;
            continue;
        }
        if (waiting) { waiting.text = cut(line, 160); waiting = null; continue; }
        const field = !body.length && /^(心情|天气)\s*[:：]\s*(.+)$/.exec(line);
        if (field) extra[field[1] === '心情' ? 'mood' : 'weather'] = cut(field[2], 12);
        else body.push(line);
    }
    return { notes: notes.filter(note => note.text).slice(0, MAX_NOTES), reply: body.length ? { ...extra, text: body.join('\n').slice(0, 6000) } : null };
}

const SKIP = /[\s\p{P}\p{S}]/u;
/** 去掉空白和标点再比；at[i] 记着第 i 个字在原文的哪里。 */
function squeeze(text) {
    let plain = '';
    const at = [];
    for (let i = 0; i < text.length; i++) if (!SKIP.test(text[i])) { plain += text[i].toLowerCase(); at.push(i); }
    return { plain, at };
}

function find(text, loose, quote) {
    const exact = quote ? text.indexOf(quote) : -1;
    if (exact >= 0) return { start: exact, end: exact + quote.length };
    // 省略号隔开的，取最长的一截去找。
    const { plain } = squeeze(quote.split(/…+|\.{3,}/).sort((a, b) => b.length - a.length)[0]);
    const from = plain.length >= 2 ? loose.plain.indexOf(plain) : -1;
    return from < 0 ? null : { start: loose.at[from], end: loose.at[from + plain.length - 1] + 1 };
}

/** 把批注贴回原句 → { lines:[[{ text, notes? }]], tail:[{quote,text}] }。跨行的只标到行尾；对不上的进 tail。 */
export function layoutPage(text, notes = []) {
    const loose = squeeze(text), marks = [], tail = [];
    for (const note of notes) {
        const hit = find(text, loose, note.quote);
        if (!hit) { tail.push({ ...note }); continue; }
        const wrap = text.indexOf('\n', hit.start);
        if (wrap > hit.start) hit.end = Math.min(hit.end, wrap);
        const near = marks.find(mark => hit.start < mark.end && mark.start < hit.end);
        if (near) { near.start = Math.min(near.start, hit.start); near.end = Math.max(near.end, hit.end); near.notes.push(note.text); }
        else marks.push({ ...hit, notes: [note.text] });
    }
    marks.sort((a, b) => a.start - b.start);
    // 一条很长的引文可能把后面两处并到一起。
    for (let i = 1; i < marks.length;) {
        if (marks[i].start >= marks[i - 1].end) { i++; continue; }
        marks[i - 1].end = Math.max(marks[i - 1].end, marks[i].end);
        marks[i - 1].notes.push(...marks[i].notes);
        marks.splice(i, 1);
    }
    let offset = 0;
    const lines = text.split('\n').map(line => {
        const start = offset, end = offset + line.length, parts = [];
        let from = start;
        for (const mark of marks.filter(m => m.start >= start && m.start < end)) {
            if (mark.start > from) parts.push({ text: text.slice(from, mark.start) });
            parts.push({ text: text.slice(mark.start, mark.end), notes: mark.notes });
            from = mark.end;
        }
        if (from < end) parts.push({ text: text.slice(from, end) });
        offset = end + 1;
        return parts;
    }).filter(parts => parts.some(part => part.text.trim()));
    return { lines, tail };
}

const extras = ({ mood, weather }) => [mood && `心情：${mood}`, weather && `天气：${weather}`].filter(Boolean).join('　');
export const diarySignal = ({ userLabel, ...page }) => [`（${userLabel}把日记本交给 TA，翻开是今天这一页）`, extras(page), page.text].filter(Boolean).join('\n');

/** 前几页，给 TA 接着往下写用。 */
export function pastPage(page, { userLabel, charName }) {
    const clip = text => [...text].slice(0, 700).join('');
    return [`—— ${page.day} · ${userLabel}写的 ——`, clip(page.text), ...(page.reply ? [`—— ${page.day} · ${charName}写的 ——`, clip(page.reply.text)] : [])].join('\n');
}
