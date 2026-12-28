import { FEED_KEYWORDS, PRIVATE_KEYWORDS, normalizeEnvelope, stripThinking, tokenize } from './output-protocol.js';
import { isBlankNote, unfoldBlocks } from './reply-blocks.js';
import { takeLetter } from './mail-format.js';
import { noteFrom } from './notebook.js';
import { feedFromToken } from '../social/feed-protocol.js';
import { avatarChoice, richPayload } from './rich-message.js';
import { wordSticker } from '../stickers/words.js';
import { buildFictionShare } from './share-protocol.js';

const LOAD = /^(?:\s*\[LOAD:\])+/i;
export const THINKING_ONLY_MESSAGE = '模型只写了思考没写消息';
export { stripThinking } from './output-protocol.js';

export function isThinkingOnly(raw) {
    const text = normalizeEnvelope(raw);
    return (LOAD.test(text) || /<\/?(?:preprint|thinking|think)>/.test(text)) && !stripThinking(text);
}

function agreement(body) {
    const [text, ...fields] = body.split(/[｜|]/).map(field => field.trim());
    if (!text) return null;
    const candidate = { text, whenText: '', whereText: '', reschedule: false };
    for (const field of fields) {
        const match = /^(时间|地点|改自)\s*[:：]\s*(.*)$/.exec(field);
        if (match?.[1] === '时间') candidate.whenText = match[2];
        if (match?.[1] === '地点') candidate.whereText = match[2];
        if (match?.[1] === '改自') candidate.changedFrom = match[2];
        if (field === '改期' || match?.[1] === '改自') candidate.reschedule = true;
    }
    return candidate;
}

/** 「描述｜横｜英文画面」：只有英文且写明没人时才算画面，直接拿去画；拍到人的另照长相写。描述里自己带的竖线不动。 */
function photo(body) {
    const parts = body.split(/[｜|]/).map(part => part.trim());
    let scene = '', size = 'tall';
    if (parts.length > 1 && /^[\x20-\x7e‘’“”]*[a-z]{3}[\x20-\x7e‘’“”]*$/i.test(parts.at(-1))) scene = parts.pop();
    if (parts.length > 1 && /^[竖横方]$/.test(parts.at(-1))) size = { 竖: 'tall', 横: 'wide', 方: 'square' }[parts.pop()];
    return { ...richPayload({ kind: 'image', desc: parts.join('｜') }), ...(/\bno humans\b/i.test(scene) && { draw: { size, scene: scene.slice(0, 1500) } }) };
}

/** 预先写好、到点才发的一条：写成「图片：…」就是照片，其余是文字。 */
export function plannedPayload(line) {
    const text = String(line ?? '').trim();
    const [bubble, more] = /^[\[［【]?图片/.test(text) ? parseReply(text).bubbles : [];
    return bubble?.kind === 'image' && !more ? bubble : { kind: 'text', text };
}

function parseRich({ keyword, args, body }) {
    switch (keyword) {
        case '收款':
        case '退还':
        case '领取': return { kind: 'receipt', action: keyword };
        case '拍一拍': return { kind: 'poke' };
        case '未接来电': return { kind: 'call', missed: true };
        case '通话': return args ? { kind: 'call', duration: args } : null;
        case '图片': return photo(body);
        case '语音': return richPayload({ kind: 'voice', seconds: args.replace(/\s*[秒″"]$/, ''), text: body });
        case '转账':
        case '红包': return richPayload({ kind: keyword === '转账' ? 'transfer' : 'redpacket', amount: args, note: body });
        case '位置':
        case '链接': {
            const fields = body.split(/[｜|]/).map(field => field.trim());
            const [title, desc, url] = fields;
            return keyword === '位置'
                ? fields.length <= 2 && richPayload({ kind: 'location', place: title, desc })
                : fields.length <= 3 && richPayload({ kind: 'link', title, desc, url });
        }
        default: return null;
    }
}

export function parseReply(raw, { stickers = [], innerVoice = false, speaker } = {}) {
    const known = stickers instanceof Set ? stickers : new Set(stickers);
    const own = [], bubbles = [], candidates = [], notes = [], feed = [], voices = [], visible = [];
    let hasRetraction = false;
    let share;
    const pushSticker = value => {
        const name = value.trim().replace(/\.(gif|png|jpe?g|webp)$/i, '');
        if (known.has(name)) bubbles.push({ kind: 'sticker', sticker: name });
        else if (!isBlankNote(name)) bubbles.push(...[wordSticker(name)].filter(Boolean)); // 清单里没有的，写成一张文字表情
    };
    // 同层时主预设的「果实」表情写成 <emoji>名.gif</emoji>，夹在话里也认。
    const pushText = text => String(text ?? '').split(/(<emoji>[^<]+<\/emoji>)/i).forEach(piece => {
        const emoji = /^<emoji>([^<]+)</i.exec(piece);
        if (emoji) pushSticker(emoji[1]);
        else if (piece.trim()) bubbles.push({ kind: 'text', text: piece.trim() });
    });
    const closeShare = () => {
        if (share) bubbles.push({ kind: 'share', share: buildFictionShare(share.args, share.body, share.lines) });
        share = null;
    };
    const { tokens, letter } = takeLetter(tokenize(unfoldBlocks(stripThinking(raw), { speaker }), 'chat', { speaker }));
    for (const token of tokens) {
        const { keyword, args, body } = token;
        if (share && !keyword && body.startsWith('>')) {
            share.lines.push(body.replace(/^>\s?/, ''));
            continue;
        }
        closeShare();
        if (token.own) {
            if (!args) own.push({ key: token.own, body }); // 写着别人名字的不算
            continue;
        }
        if (PRIVATE_KEYWORDS.has(keyword)) {
            if (keyword === '心声' && innerVoice) voices.push(token);
            const note = noteFrom(token);
            if (note) notes.push(note);
            continue;
        }
        if (FEED_KEYWORDS.has(keyword)) {
            const item = feedFromToken(token);
            if (item) feed.push(item);
            continue;
        }
        if (keyword === '换头像') {
            if (body) bubbles.push(avatarChoice(body));
            continue;
        }
        if (keyword === '##') continue;
        if (body) visible.push(body);
        switch (keyword) {
            case '':
            case '消息': pushText(body); break;
            case '表情': pushSticker(body); break;
            case '撤回':
                if (!body) break;
                if (hasRetraction) pushText(body);
                else bubbles.push({ kind: 'retract', text: body });
                hasRetraction = true;
                break;
            case '引用':
                if (body && /^「[^」]+」$/.test(args)) bubbles.push({ kind: 'text', text: body, quoteKeyword: args.slice(1, -1) });
                else pushText(body);
                break;
            case '约定': {
                const candidate = agreement(body);
                if (candidate) candidates.push(candidate);
                break;
            }
            case '分享':
                if (args && body) share = { args, body, lines: [] };
                else pushText(body);
                break;
            case '转发':
                if (/^F\d{1,2}$/i.test(args)) bubbles.push({ kind: 'forward', ref: args.toUpperCase() });
                pushText(body);
                break;
            case '收款':
            case '退还':
            case '领取':
            case '拍一拍':
            case '未接来电':
                if (body) pushText(body);
                else bubbles.push(parseRich(token));
                break;
            default: {
                let rich = null;
                try { rich = parseRich(token); } catch { /* 金额、秒数、网址不合规的，照原话显示。 */ }
                if (rich) bubbles.push(rich);
                else if (body) pushText([keyword, args].filter(Boolean).join(' ') + '：' + body);
            }
        }
    }
    closeShare();
    const last = bubbles.findLastIndex(bubble => !['forward', 'receipt', 'avatarChoice'].includes(bubble.kind));
    for (const { args, body } of voices) {
        if (!/^[^\[\]<>｜|]+$/.test(body) || Array.from(body).length > 120) continue;
        const bubble = bubbles[args ? Number(args) - 1 : last];
        if (bubble && !bubble.innerVoice) bubble.innerVoice = body;
    }
    const text = visible.join('\n');
    return { bubbles, candidates, text, ...(own.length && { own }), ...(notes.length && { notes }), ...(feed.length && { feed }), ...(letter && { letter }), ...(!text && !bubbles.length && isThinkingOnly(raw) ? { kind: 'empty', message: THINKING_ONLY_MESSAGE } : {}) };
}
