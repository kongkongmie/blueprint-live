// 空明手札 · 零件（parts）：只把数据画成 HTML 字符串，不碰存档、不发请求。
// 换版式包时，业务控制器（src/apps/chat-controller.js）原样复用，只换这里的长相。
import { chatImageSrc, describeMessagePlain, guessSex, paymentStatus, safeHttpUrl, safeImageSrc } from '../../src/apps/kit.js';
import { defaultImageCard, defaultShare, defaultSticker, renderMessageBody } from '../../src/ui/message-parts.js';
import { botanical, cat, station } from './art.js';
import { icon } from './icons.js';

import { avatarPrint } from './materials.js';
import { plates } from './prints.js';
import { photoNote } from './fake-photo.js';
import { drawnPhoto } from './drawn-photo.js';

const BRAIN_FACE = new URL('./media/brain.svg', import.meta.url).href;

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function portrait(contact, cls = '', srcOverride = '', style = '') {
    const key = typeof contact === 'string' ? contact : (contact?.name || contact?.avatarRuleKey || contact?.id || '');
    if (contact?.isBrain && !contact.avatar) {
        return `<span class="lv-portrait lv-brain-face ${cls}" aria-hidden="true"><img alt="" src="${BRAIN_FACE}"></span>`;
    }
    const print = avatarPrint(key);
    const photo = safeImageSrc(srcOverride || contact?.avatarUrl || contact?.avatar);
    return `<span class="lv-portrait ${cls}" aria-hidden="true" data-print="${print}" data-identity="${esc(contact?.id || key)}" data-face="${esc(key)}" data-style="${esc(style)}" data-sex="${guessSex(contact?.personaCard || contact?.persona)}" ${photo ? `data-photo="${esc(photo)}"` : ''}>`
        + `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.4"><path d="${plates[print]}"/></svg></span>`;
}

export function engraving(kind = 'letters') {
    const key = kind === 'rain' ? 'showers' : kind;
    return `<svg class="lv-etch" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.45" fill="none" aria-hidden="true">${icon(key, 1).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg>`;
}

export function btn(action, inner, cls = '', title = '') {
    return `<button type="button" ${cls.includes('lv-selected') ? 'aria-pressed="true"' : ''} class="lv-btn ${cls}" data-act="${esc(action)}" ${title ? `aria-label="${esc(title)}" title="${esc(title)}"` : ''}>${inner}</button>`;
}
export const go = (path, inner, cls = '', title = '') => btn(`go:${path}`, inner, cls, title);
export const label = text => `<small class="lv-kicker">${text}</small>`;
export const modeButton = mode => btn('mode', icon(mode === 'day' ? 'sun' : 'moon'), 'lv-iconbtn', '切换日夜');

export function picture(wall) {
    if (wall === 'plain') return '<div class="lv-plain-art"></div>';
    if (wall === 'leaf') return botanical();
    return station();
}

export function heading({ back = 'home', backAction, title = '', subtitle = '', right, face = '', mode = 'day', subtitleAction = '' }) {
    const line = `<i class="lv-dot"></i>${esc(subtitle)}`;
    const detail = subtitleAction ? btn(subtitleAction, line + icon('down', 10), 'lv-statuslink', `在场状态：${subtitle}`) : line;
    return `<header class="lv-top">${btn(backAction || `go:${back}`, icon('back', 20), 'lv-iconbtn', '返回')}${face}<div><b>${esc(title)}</b>${subtitle ? `<small>${detail}</small>` : ''}</div><span class="lv-topbuttons">${right ?? modeButton(mode)}</span></header>`;
}

export function empty({ iconName = 'letters', title = '', desc = '', actionHTML = '' } = {}) {
    return `<div class="lv-folioempty"><h2>${title}</h2>${desc ? `<p>${esc(desc)}</p>` : ''}${actionHTML}</div>`;
}

export const timeSeparator = text => `<div class="lv-sep"><span>${esc(text)}</span></div>`;

const STICKER_NAMES = ['猫猫探头', '猫猫摊平', '笑到打滚', '抱抱', '晚安'];
const STICKER_SHAPES = [
    'M8 31V18l3-10 9 7h15l9-7 4 10v13Q28 44 8 31ZM18 25h3m12 0h3m-12 5q4 4 8 0',
    'M4 32q0-12 10-13l4-7 7 6h14q13 1 13 14ZM12 27h4m7 0h4m7 3h7',
    'M9 29q0-8 9-11l1-8 9 5 10-2 2 9q10 8 0 15-24 8-31-8ZM18 25l4 2m12 0 4-2m-13 7q4 5 8 0',
    'M27 36S7 25 9 16c2-9 13-9 18-2 7-8 17-6 19 2 2 9-19 20-19 20Z',
    'M38 31A16 16 0 0 1 21 9a15 15 0 1 0 17 22Zm6-18v10m-5-5h10',
];
export const STICKERS = STICKER_NAMES;
export function sticker(ref) {
    if (ref && typeof ref === 'object') {
        if (ref.missing) return `<span class="lv-stickerfallback">[${esc(ref.name || '表情')}]</span>`;
        if (ref.src) return defaultSticker(ref);
        const name = String(ref.name ?? '');
        if (ref.packId === 'pack-art' || STICKER_NAMES.includes(name)) return sticker(name);
        return `<span class="lv-stickerfallback">[${esc(name || '表情')}]</span>`;
    }
    const name = String(ref ?? '');
    const i = STICKER_NAMES.indexOf(name);
    if (i === 0) return cat();
    return `<svg width="48" height="38" viewBox="0 0 56 44" role="img" aria-label="${esc(name)}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${STICKER_SHAPES[Math.max(0, i)]}"/></svg>`;
}

export const share = (s, ctx) => defaultShare(s, ctx);
export const imageCard = image => defaultImageCard(image);

// 收到的红包与转账：待处理时给操作，处理过就只剩状态。
const settleButtons = m => '<span class="lv-settle">' + (m.kind === 'redpacket'
    ? btn('settle:accept:' + m.id, '领取', 'lv-link')
    : btn('settle:accept:' + m.id, '收下', 'lv-link') + btn('settle:return:' + m.id, '退回', 'lv-link')) + '</span>';

/** 信与出门的卡片：没拆的只有信封，不露一个字。 */
function mailCard({ mail = {} }) {
    const open = (inner, cls, title) => btn('open-mail:' + mail.letterId, inner, 'lv-rich lv-mailcard ' + cls, title);
    const line = (key, title, note = '') => `<div class="lv-rich lv-mailcard">${`<small>${icon(key, 16)}${esc(title)}</small>`}${note}</div>`;
    switch (mail.type) {
        case 'letter': return open(`<span class="lv-mailflap"></span><b>寄来一封信</b><small>${icon('right', 13)}去信箱拆开</small>`, 'lv-mailenvelope', '去信箱拆开这封信');
        case 'postcard': return open(`<b>从${esc(mail.place)}寄来的明信片</b><small>${icon('right', 13)}翻过来看看</small>`, 'lv-mailpostcard', '看这张明信片');
        case 'sent': return line('envelope', '你的信寄到了');
        case 'depart': return line('map', '送 TA 出门', `<b>去${esc(mail.place)}</b>${mail.items?.length ? `<span class="lv-caption">带上了${esc(mail.items.join('、'))}</span>` : ''}`);
        case 'home': return line('home', mail.early ? '提前到家' : '到家了', `<b>从${esc(mail.place)}回来</b>`
            + (mail.used ?? []).map(u => `<span class="lv-caption"><i>${esc(u.item)}</i>${esc(u.story)}</span>`).join('') + (mail.gift ? `<span class="lv-caption"><i>带回</i>${esc(mail.gift)}</span>` : ''));
        case 'diary-out': return line('book', '日记交给 TA 了');
        case 'diary-back': return btn('open-diary', `<b>日记还回来了</b><small>${icon('right', 13)}翻开看看</small>`, 'lv-rich lv-mailcard lv-mailpostcard', '翻开交换日记');
        default: return '';
    }
}

function richBody(m, canSettle = false, canOpenCall = false, photo = {}) {
    const tag = (key, text) => `<small>${icon(key, 16)}${esc(text)}</small>`;
    const detail = text => text ? `<span class="lv-caption">${esc(text)}</span>` : '';
    switch (m.kind) {
        case 'image': {
            const src = chatImageSrc(m.src);
            if (!src && !m.desc) return '';
            return src ? `<figure class="lv-shot"><img alt="${esc(m.desc || '照片')}" src="${esc(src)}">${photoNote(m.desc)}</figure>`
                : drawnPhoto(photo.draw, { desc: m.desc, cls: 'lv-shot', contactId: photo.from });
        }
        case 'voice': {
            const wave = [4,9,16,8,5,12,22,14,7,5,11,16,9,19,10,6,12,7,4].map(h => `<i style="height:${h}px"></i>`).join('');
            return `<details class="lv-rich lv-audio"><summary aria-label="展开语音文字，${esc(m.seconds)} 秒">${wave}<b>${esc(m.seconds)}″</b>${icon('down', 13)}</summary>${detail(m.text)}</details>`;
        }
        case 'transfer':
        case 'redpacket':
            return `<div class="lv-rich lv-pay lv-${m.kind}">${tag(m.kind, m.kind === 'transfer' ? '转账' : '红包')}${m.amount ? `<strong>¥ ${esc(m.amount)}</strong>` : ''}${detail(m.note)}<footer>${m.status === 'accepted' ? icon('check', 14) : ''}${paymentStatus(m)}${canSettle && m.status === 'pending' ? settleButtons(m) : ''}</footer></div>`;
        case 'location':
            return `<div class="lv-rich lv-place"><span class="lv-streets">${icon('location', 29)}<small>地点示意图</small></span><b>${esc(m.place)}</b>${detail(m.desc)}</div>`;
        case 'link': {
            const url = safeHttpUrl(m.url);
            const card = tag('link', url ? new URL(url).hostname : '链接') + `<b>${esc(m.title)}</b>` + detail(m.desc);
            return url ? btn('visit:' + m.id, card, 'lv-rich lv-web') : `<div class="lv-rich lv-web">${card}</div>`;
        }
        case 'call': {
            const text = icon('handset', 16) + esc(m.missed ? m.from !== 'me' ? '未接来电' : m.declined ? '对方没接' : '没有接通' : '通话 ' + m.duration);
            return canOpenCall ? btn('call-record:' + m.id, text + icon('right', 12), 'lv-call', '通话记录') : `<span class="lv-call">${text}</span>`;
        }
        case 'mail': return mailCard(m);
        default: return '';
    }
}

/** 单条消息。item = groupMessages 的 { msg, mine, continued }；ctx = { contact, name, contactAvatar, userAvatar }。 */
export function messageBubble(item, ctx = {}) {
    const { msg, mine, continued } = item;
    const voice = ctx.perspective && !mine && typeof msg.innerVoice === 'string' && msg.innerVoice.trim()
        ? '<details class="lv-inner-voice"><summary aria-label="看 TA 的心声">' + icon('eye', 16) + '<span>心声</span></summary><p>' + esc(msg.innerVoice) + '</p></details>' : '';
    if (msg.kind === 'retracted') {
        const label = mine ? '你撤回了一条消息' : `${esc(msg.speaker || 'TA ')}撤回了一条消息`;
        const content = mine ? label + ' ' + btn('reedit:' + msg.id, '重新编辑', 'lv-link')
            : msg.retracted?.seenByUser ? btn('review-retraction:' + msg.id, label + ' · 你看到了', 'lv-link') : label;
        return '<div class="lv-retraction" data-msg="' + esc(msg.id) + '">' + content + voice + '</div>';
    }
    const isArchived = !!msg.archived;
    const isDraft = !isArchived && msg.deliveryState === 'draft';
    const draftMeta = isDraft ? `<div class="lv-delivery lv-draftmeta"><span>待发送</span>${btn(`rmdraft:${msg.id}`, '撤回', 'lv-link')}</div>` : '';
    if (msg.kind === 'system_note' || msg.kind === 'poke') {
        const text = msg.kind !== 'poke' ? msg.text : mine ? `你拍了拍${msg.target || ' TA'}`
            : `${msg.visibility === 'group' && msg.speaker ? msg.speaker : 'TA '}拍了拍你`;
        return `<div class="lv-event" data-msg="${esc(msg.id)}">${esc(text)}${voice}${draftMeta}</div>`;
    }
    const face = continued ? '' : !mine && ctx.peerFace ? ctx.peerFace : portrait(mine ? 'me' : (ctx.contact ?? msg.from), '', mine ? (ctx.userAvatar ?? '') : (ctx.contactAvatar ?? ''));
    const speaker = !mine && !continued && msg.visibility === 'group' && msg.speaker
        ? `<small class="lv-delivery">${esc(msg.speaker)}</small>` : '';
    const rich = richBody(msg, !!ctx.canSettle && !mine && !isArchived, !!ctx.canCall, { draw: isDraft ? null : ctx.draw, from: mine ? 'me' : msg.from });
    const body = rich || renderMessageBody(msg, { sticker, share, imageCard }, { ...ctx, msgId: msg.id });
    const attached = msg.feedPost ? `<div class="lv-messagequote"><b>${esc(msg.feedPost.label)}</b><span>${esc(msg.feedPost.text)}</span></div>` : '';
    const quote = item.quote ? btn('jump:' + msg.quoteId, (item.quoteFrom ? `<b>${esc(item.quoteFrom)}</b>` : '') + `<span>${esc(item.quote)}</span>`, 'lv-messagequote', '回到被引用的那条')
        : item.quoteGone ? '<div class="lv-messagequote"><span>原消息已不在当前剧情</span></div>' : '';
    const aria = esc(describeMessagePlain(msg));
    const kindCls = rich && msg.kind !== 'call' ? 'lv-richbubble' : { sticker: 'lv-sticker', share: 'lv-sharebubble', image: 'lv-imgbubble' }[msg.kind] ?? '';
    const failed = !isArchived && msg.deliveryState === 'failed' ? btn(`retry:${msg.id}`, '未送达 · 重试', 'lv-failure') : '';
    const visionFailed = mine && !isArchived && msg.kind === 'image' && msg.vision?.failed
        ? btn(`retry-vision:${msg.id}`, '识图失败 · 重新识图', 'lv-link') : '';
    const note = isArchived ? '' : ({ delivered_busy: '已送达 · 对方正在忙', delivered_asleep: '已送达 · 对方可能睡了' }[msg.deliveryState] ?? '');
    const pending = !isArchived && msg.deliveryState === 'pending' ? '<div class="lv-delivery" data-pending>发送中…</div>' : '';
    return `<article class="lv-msg ${mine ? 'lv-mine' : 'lv-theirs'} ${continued ? 'lv-continued' : ''} ${isArchived ? 'lv-archived' : ''}" data-msg="${esc(msg.id)}"${item.retracting ? ' data-retracting' : ''}>${face}<div class="lv-msgbody">${speaker}${kindCls ? quote : ''}<div class="lv-bubble ${kindCls} ${isDraft ? 'lv-draft' : ''}" aria-label="${aria}">${attached}${kindCls ? '' : quote}${body}</div>${voice}${draftMeta}${failed}${visionFailed}${note ? `<div class="lv-delivery">${note}</div>` : ''}${pending}</div></article>`;
}

export function agreementPin(a) {
    if (!a) return '';
    const head = `有效约定${a.meta ? ` · ${esc(a.meta)}` : ''}`;
    // 改期时旧约单独一小行（删除线），新约另起一行整句显示，免得手机上三段挤成碎行
    const text = a.was ? `<del>${esc(a.was)}</del>${icon('arrow', 15)}<span>${esc(a.text)}</span>` : esc(a.text);
    return btn('ledger', `${icon('pin', 17)}<div><small>${head}</small><b${a.was ? ' class="lv-pin-moved"' : ''}>${text}</b></div>${icon('right', 15)}`, 'lv-pin');
}

export function agreementCandidateCard(a, { enabled = true, editable = false } = {}) {
    const text = a.was ? `${esc(a.text)}（原：${esc(a.was)}）` : esc(a.text);
    return `<div class="lv-candidate"><div>${icon('book', 20)}<small>约定候选${a.rescheduled || a.meta ? '' : ''}</small></div><p>${text}</p>${a.meta ? `<small class="lv-contactmeta">${esc(a.meta)}</small>` : ''}${enabled ? `<footer>${btn(`accept:${a.id}`, `确认 ${icon('check', 13)}`, 'lv-smallprimary')}${editable ? btn(`edit-agreement:${a.id}`, '修改一句') : ''}${btn(`ignore:${a.id}`, '忽略')}</footer>` : ''}</div>`;
}

export const typingIndicator = (name, group) => `<div class="lv-typing" role="status"><b>•••</b> ${group ? '群里有人' : esc(name || '对方')}正在输入…</div>`;

/** 见面预览弹层里的约定行：改期只显示「旧约（删除线）→ 新约」一次，没改期就一行；时间 / 地点只补约定原文里没写的部分。 */
export const meetRoute = pin => (pin ? `<div class="lv-route">${pin.was ? `<del>${esc(pin.was)}</del>${icon('arrow', 16)}` : ''}<strong>${esc(pin.text)}</strong>${pin.extra ? `<small>${esc(pin.extra)}</small>` : ''}</div>` : '');
export const meetPreviewHeader = (contact, routeText = '') => `<div class="lv-meethead"><small>手札　/　见面预览</small><h1>去见${esc(contact?.remark || contact?.name || '')}${icon('book', 26)}</h1></div>${routeText ? `<div class="lv-route"><span>${routeText}</span></div>` : ''}`;

export { icon };
