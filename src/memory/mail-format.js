// 信、明信片、出门一趟：模型写回来的东西怎么拆，聊天记录里怎么念。纯函数，返回纯文字，界面自行转义。
import { FEED_KEYWORDS, PRIVATE_KEYWORDS, isBlankNote, sectionBlocks, stripThinking, tokenize } from './output-protocol.js';

/** 出门多久：几小时、写几张明信片。 */
export const SPANS = Object.freeze({
    half: { label: '半天', hours: 6, cards: 2 }, day: { label: '一天', hours: 24, cards: 3 }, three: { label: '三天', hours: 72, cards: 4 },
});
export const MAX_ITEMS = 5;
const BLOCKS = /<(meow_FM|status|status_bar|statusbar|状态栏)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const LETTER = /^寄信\s*[:：]?\s*$/;
const cut = (text, max) => { const chars = [...String(text ?? '').replace(/\s+/g, ' ').trim()]; return chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join(''); };

function letterBody(lines) {
    let enclosed = '';
    const kept = lines.map(line => line.replace(/^\[LOAD:\]\s*/i, '').trim()).filter(line => {
        const found = /^夹着\s*[:：]\s*(.+)$/.exec(line);
        if (found && !isBlankNote(found[1])) enclosed = cut(found[1], 60);
        return line && !found && !/^(?:```|#{1,3}\s)/.test(line);
    });
    return kept.length && !(kept.length === 1 && isBlankNote(kept[0])) ? { text: kept.join('\n').slice(0, 6000), ...(enclosed && { enclosed }) } : null;
}

/** 回信 → { text, enclosed? }；没写出东西就是 null。 */
export const parseLetter = raw => letterBody(stripThinking(raw).replace(BLOCKS, '').split(/\r?\n/));

/** 聊天回信里夹带的「## 寄信」：从气泡里摘出来。心声、小本本、动态仍归聊天。 */
export function takeLetter(tokens) {
    const at = tokens.findIndex(token => token.keyword === '##' && LETTER.test(token.args));
    if (at < 0) return { tokens, letter: null };
    const stays = token => PRIVATE_KEYWORDS.has(token.keyword) || FEED_KEYWORDS.has(token.keyword);
    const block = tokens.slice(at);
    return { tokens: [...tokens.slice(0, at), ...block.filter(stays)],
        letter: letterBody(sectionBlocks(block.filter(token => !FEED_KEYWORDS.has(token.keyword))).get(block[0].args) ?? []) };
}

/** 出门一趟 → { place, leaving:[], cards:[{hours,desc,text}], used:[{item,story}], gift, says:[], early:[] }。 */
export function parseTrip(raw, { speaker } = {}) {
    const out = { place: '', leaving: [], cards: [], used: [], gift: '', says: [], early: [] };
    let part = 'start', field = null;
    const card = () => out.cards.at(-1);
    for (const { keyword, args, body } of tokenize(stripThinking(raw).replace(BLOCKS, ''), 'mail', { speaker })) {
        if (PRIVATE_KEYWORDS.has(keyword)) continue;
        if (keyword === '##') {
            part = /提前/.test(args) ? 'early' : /明信片/.test(args) ? 'card' : 'home';
            if (part === 'card') out.cards.push({ hours: null, desc: '', text: '' });
            field = null;
            continue;
        }
        const text = body.trim();
        if (!text) continue;
        field = keyword || field;
        if (part === 'card') {
            if (field === '时候') { const hours = parseFloat(/\d+(?:\.\d+)?/.exec(text)?.[0]); card().hours ??= Number.isFinite(hours) ? hours : null; }
            else if (field === '画面') card().desc = [card().desc, text].filter(Boolean).join('，').slice(0, 300);
            else if (field === '背面') card().text = [card().text, text].filter(Boolean).join('\n').slice(0, 1500);
        } else if (field === '去处') { if (keyword) out.place = cut(text, 24); }
        else if (field === '出门') out.leaving.push(text);
        else if (field === '用上') {
            const [item, ...story] = text.split(/[｜|]/);
            if (keyword && story.length) out.used.push({ item: cut(item, 20), story: story.join('｜').trim().slice(0, 200) });
        } else if (field === '带回') { if (keyword) out.gift = cut(text, 120); }
        else if (field === '回来说') (part === 'early' ? out.early : out.says).push(text);
    }
    out.cards = out.cards.filter(item => item.desc && item.text).slice(0, 4);
    out.leaving = out.leaving.slice(0, 4);
    out.used = out.used.slice(0, MAX_ITEMS);
    out.says = out.says.slice(0, 6);
    out.early = out.early.slice(0, 3);
    return out;
}

export const letterSignal = ({ userLabel, text }) => `（${userLabel}寄来的信，刚拆开）\n${text}`;
export function tripSignal({ userLabel, wish, items, span }) {
    return [`（${userLabel}送 TA 出门，去${SPANS[span].label}）`, wish ? `想让 TA 去：${wish}` : '去哪儿由 TA 定。',
        items.length ? `往 TA 包里放了：${items.join('、')}` : '包里没放别的，就平时带的东西。'].join('\n');
}

/** 给模型看的聊天记录。只会用在已经送到的东西上。 */
export function mailSentence({ mail = {} }) {
    const quote = mail.brief ? `，写着：「${mail.brief}」` : '';
    switch (mail.type) {
        case 'sent': return `（寄来的信到了${quote}）`;
        case 'letter': return `（寄出的信，对方收到了${quote}）`;
        case 'postcard': return `（从${mail.place}寄来一张明信片，画面是${mail.desc}；背面${quote.slice(1)}）`;
        case 'depart': return `（送出门${SPANS[mail.span]?.label ?? '一趟'}，去${mail.place}${mail.items?.length ? '；包里放了' + mail.items.join('、') : ''}）`;
        case 'home': return `（从${mail.place}${mail.early ? '提前' : ''}回来了${(mail.used ?? []).map(u => `；${u.item}：${u.story}`).join('')}${mail.gift ? '；带回' + mail.gift : ''}）`;
        case 'diary-out': return `（把交换日记交过来，这一页写着：「${mail.brief}」）`;
        case 'diary-back': return `（还回了交换日记。对方那页，${mail.notes?.length ? mail.notes.join('；') + '。' : ''}自己那页写着：「${mail.brief}」）`;
        default: return '';
    }
}

/** 列表、朗读标签：不露内容，没拆的信也安全。 */
export const mailPlain = ({ mail = {} }) => ({ sent: '[你的信寄到了]', letter: '[信]', postcard: '[明信片]', depart: '[出门]', home: '[回来了]', 'diary-out': '[交换日记]', 'diary-back': '[日记还回来了]' })[mail.type] ?? '[信]';
export const brief = text => cut(text, 400);
