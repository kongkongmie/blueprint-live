// 空明手札 · 零件（parts）：只把数据画成 HTML 字符串，不碰存档、不发请求。
// 换版式包时，业务控制器（src/apps/chat-controller.js）原样复用，只换这里的长相。
import { translationLine } from './translation.js';
import { wordCard } from './word-card.js';
import { chatImageSrc, describeMessagePlain, guessSex, paymentStatus, safeHttpUrl, safeImageSrc, shownName } from '../../src/apps/kit.js';
import { defaultImageCard, defaultShare, defaultSticker, renderMessageBody } from '../../src/ui/message-parts.js';
import { icon } from './icons.js';

import { avatarPrint } from './materials.js';
import { plates } from './prints.js';
import { photoNote } from './fake-photo.js';
import { drawnPhoto } from './drawn-photo.js';
import { bubbleAttr, skinClass, skinVoice } from './looks/bubbles.js';
import { recipeAttrs, stickerHTML, advancedAttrs, decorateVoice } from './looks/bubble-design.js';
import { framed } from './looks/frames.js';

// 主脑和果农（自绘）没换过头像时用的
const HOUSE_FACES = { brain: new URL('./media/brain.svg', import.meta.url).href, farmer: new URL('./media/farmer.svg', import.meta.url).href };

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function portrait(contact, cls = '', srcOverride = '', style = '') {
    const key = typeof contact === 'string' ? contact : (contact?.name || contact?.avatarRuleKey || contact?.id || '');
    const house = contact?.isBrain ? 'brain' : contact?.isFarmer ? 'farmer' : '';
    if (house && !contact.avatar) {
        return `<span class="lv-portrait lv-brain-face ${cls}" aria-hidden="true"><img alt="" src="${HOUSE_FACES[house]}"></span>`;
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

export function heading({ back = 'home', backAction, title = '', subtitle = '', right, face = '', mode = 'day', subtitleAction = '', titleBlock = '' }) {
    const line = `<i class="lv-dot"></i>${esc(subtitle)}`;
    const detail = subtitleAction ? btn(subtitleAction, line + icon('down', 10), 'lv-statuslink', `在场状态：${subtitle}`) : line;
    return `<header class="lv-top">${btn(backAction || `go:${back}`, icon('back', 20), 'lv-iconbtn', '返回')}${face}${titleBlock || `<div><b>${esc(title)}</b>${subtitle ? `<small>${detail}</small>` : ''}</div>`}<span class="lv-topbuttons">${right ?? modeButton(mode)}</span></header>`;
}

export function empty({ iconName = 'letters', title = '', desc = '', actionHTML = '' } = {}) {
    return `<div class="lv-folioempty"><h2>${title}</h2>${desc ? `<p>${esc(desc)}</p>` : ''}${actionHTML}</div>`;
}

export const timeSeparator = text => `<div class="lv-sep"><span>${esc(text)}</span></div>`;

// 手绘表情：media/doodle 里的透明线稿当遮罩，颜色跟着字走，日夜都看得清。
const DOODLES = {
    猫猫探头: 'peek', 猫猫摊平: 'flat', 笑到打滚: 'laugh', 抱抱: 'hug', 晚安: 'night', 大哭: 'cry', 气炸了: 'angry', 没脸见人: 'shy', 行: 'ok', 给你我的心: 'heart',
    狗狗呆住: 'dog', 兔兔摊手: 'shrug', 求求你: 'beg', 嗦面: 'eat', 躺平了: 'dead', 鸭鸭路过: 'duck', 偷偷看: 'spy', 扭起来: 'dance', 撒花: 'party', 拜拜: 'bye',
};
export const STICKERS = Object.keys(DOODLES);
export function sticker(ref) {
    if (ref && typeof ref === 'object') {
        if (ref.missing) return wordCard(ref.name);
        if (ref.src) return defaultSticker(ref);
        const name = String(ref.name ?? '');
        if (ref.packId === 'pack-art' || Object.hasOwn(DOODLES, name)) return sticker(name);
        return `<span class="lv-stickerfallback">[${esc(name || '表情')}]</span>`;
    }
    const name = String(ref ?? '');
    if (!Object.hasOwn(DOODLES, name)) return `<span class="lv-stickerfallback">[${esc(name || '表情')}]</span>`;
    return `<i class="lv-doodle" role="img" aria-label="${esc(name)}" style="--art:url('${new URL(`./media/doodle/${DOODLES[name]}.webp`, import.meta.url).href}')"></i>`;
}

export const share = (s, ctx) => defaultShare(s, ctx);
export const imageCard = image => defaultImageCard(image);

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

/** 读过的链接：标题、简介、封面、来源；自己说的话留在卡片下面。 */
function linkCard(m) {
    const { url, site, title, desc, cover, failed } = m.linkCard;
    const src = safeImageSrc(cover);
    const note = failed ? (title ? '没读到网页，TA 只看得到标题' : '没读到网页，TA 只知道你发了链接') : m.desc || desc;
    return btn('visit:' + m.id, `<span class="lv-linkrow"><span><b>${esc(title || new URL(url).hostname)}</b>${note ? `<span class="lv-caption">${esc(note)}</span>` : ''}</span>${src ? `<img class="lv-sharethumb" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`
        + `<footer>${icon('link', 13)}${esc(site)}</footer>`, 'lv-rich lv-web lv-linkcard', '打开链接');
}

function richBody(m, canOpenPayment = false, canOpenCall = false, photo = {}) {
    const tag = (key, text) => `<small>${icon(key, 16)}${esc(text)}</small>`;
    const detail = text => text ? `<span class="lv-caption">${esc(text)}</span>` : '';
    if (m.linkCard && safeHttpUrl(m.linkCard.url)) return linkCard(m);
    switch (m.kind) {
        case 'image': {
            const src = chatImageSrc(m.src);
            if (!src && !m.desc) return '';
            return src ? `<figure class="lv-shot"><img alt="${esc(m.desc || '照片')}" src="${esc(src)}">${photoNote(m.desc)}</figure>`
                : drawnPhoto(photo.draw, { desc: m.desc, cls: 'lv-shot', contactId: photo.from });
        }
        case 'voice': {
            const wave = [4,9,16,8,5,12,22,14,7,5,11,16,9,19,10,6,12,7,4].map(h => `<i style="height:${h}px"></i>`).join('');
            return `<details class="lv-rich lv-audio"><summary aria-label="展开语音文字，${esc(m.seconds)} 秒">${wave}<b>${esc(m.seconds)}″</b>${icon('down', 13)}</summary>${detail(m.text)}${translationLine(m)}</details>`;
        }
        case 'transfer':
        case 'redpacket':
            {
                const content = `${tag(m.kind, m.kind === 'transfer' ? '转账' : '红包')}${m.amount ? `<strong>¥ ${esc(m.amount)}</strong>` : ''}${detail(m.note)}<footer>${m.status === 'accepted' ? icon('check', 14) : ''}${canOpenPayment && (m.status ?? 'pending') === 'pending' ? '点开收下' : paymentStatus(m)}</footer>`;
                return canOpenPayment ? btn('open-payment:' + m.id, content, `lv-rich lv-pay lv-${m.kind}`, '查看收款详情') : `<div class="lv-rich lv-pay lv-${m.kind}">${content}</div>`;
            }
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

/** 单条消息。item = groupMessages 的 { msg, mine, continued }；ctx = { contact, name, contactAvatar, userAvatar, look }，look 是 lookFor 给的气泡款和头像框。 */
export function messageBubble(item, ctx = {}) {
    const { msg, mine, continued } = item, look = ctx.look ?? {};
    const voice = ctx.perspective && !mine && typeof msg.innerVoice === 'string' && msg.innerVoice.trim()
        ? '<details class="lv-inner-voice"><summary aria-label="看 TA 的心声">' + icon('eye', 16) + '<span>心声</span></summary><p>' + esc(msg.innerVoice) + '</p></details>' : '';
    if (msg.kind === 'retracted') {
        const label = mine ? '你撤回了一条消息' : `${esc(msg.speaker || 'TA ')}撤回了一条消息`;
        const content = ctx.readOnly ? label : mine ? label + ' ' + btn('reedit:' + msg.id, '重新编辑', 'lv-link')
            : msg.retracted?.seenByUser ? btn('review-retraction:' + msg.id, label + ' · 你看到了', 'lv-link') : label;
        return '<div class="lv-retraction" data-msg="' + esc(msg.id) + '">' + content + voice + '</div>';
    }
    const isArchived = !!msg.archived;
    const isDraft = !isArchived && msg.deliveryState === 'draft';
    const draftMeta = isDraft ? `<div class="lv-delivery lv-draftmeta"><span>待发送</span>${btn(`rmdraft:${msg.id}`, '撤回', 'lv-link')}</div>` : '';
    if (msg.kind === 'system_note' || msg.kind === 'poke') {
        const text = msg.kind !== 'poke' ? msg.text : mine ? msg.suffix ? `你拍了拍「${msg.target}」${msg.suffix}` : `你拍了拍${msg.target || ' TA'}`
            : `${msg.visibility === 'group' && msg.speaker ? msg.speaker : 'TA '}拍了拍你${msg.suffix || ''}`;
        return `<div class="lv-event" data-msg="${esc(msg.id)}">${esc(text)}${voice}${draftMeta}</div>`;
    }
    const face = continued ? '' : framed(mine && ctx.mineFace ? ctx.mineFace : !mine && ctx.peerFace ? ctx.peerFace : portrait(mine ? 'me' : (ctx.contact ?? msg.from), '', mine ? (ctx.userAvatar ?? '') : (ctx.contactAvatar ?? '')), look.frame);
    const speaker = !mine && !continued && msg.visibility === 'group' && msg.speaker
        ? `<small class="lv-delivery">${esc(msg.speaker)}</small>` : '';
    const rich = richBody(msg, !ctx.readOnly && !mine && !isDraft, !!ctx.canCall, { draw: isDraft ? null : ctx.draw, from: mine ? 'me' : msg.from });
    const designed = !isDraft && (msg.kind === 'text' || msg.kind === 'voice') && look.bubble === 'own' && (look.recipe || look.saved);
    const voiceBody = rich ? skinVoice(rich, look.bubble) : '';
    const body = rich ? designed && msg.kind === 'voice' ? decorateVoice(voiceBody, look, continued) : voiceBody : renderMessageBody(msg, { sticker, share, imageCard }, { ...ctx, msgId: msg.id });
    const designAttr = designed ? recipeAttrs(look.recipe) : '';
    const designMarks = designed && msg.kind === 'text' ? stickerHTML(look.recipe, continued) : '';
    const designCss = designed && msg.kind === 'text' ? advancedAttrs(look.css) : '';
    const skin = look.bubble && skinClass(look.bubble) ? ' lv-skin' : '';
    const said = msg.linkCard?.said ? `<div class="lv-bubble${skin}">${esc(msg.linkCard.said)}</div>` : '';
    const byUser = msg.byUser ? '<small class="lv-delivery">这句是你替 TA 发的</small>' : '';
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
    return `<article class="lv-msg ${mine ? 'lv-mine' : 'lv-theirs'} ${continued ? 'lv-continued' : ''} ${isArchived ? 'lv-archived' : ''}" data-msg="${esc(msg.id)}"${bubbleAttr(look.bubble)}${look.saved ? ' data-bubble-saved' : ''}${designAttr}${item.retracting ? ' data-retracting' : ''}>${face}<div class="lv-msgbody">${speaker}${kindCls ? quote : ''}<div class="lv-bubble ${kindCls} ${isDraft ? 'lv-draft' : ''}${kindCls || isDraft ? '' : skin}" aria-label="${aria}"${designCss}>${attached}${kindCls ? '' : quote}${body}${msg.kind === 'voice' ? '' : translationLine(msg)}${designMarks}</div>${said}${byUser}${voice}${draftMeta}${failed}${visionFailed}${note ? `<div class="lv-delivery">${note}</div>` : ''}${pending}</div>${msg.deliveryState === 'refused' ? '<span class="lv-bond-refused" role="img" aria-label="未送达" title="未送达">!</span>' : ''}</article>`;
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

/** 线下模式预览弹层里的约定行：改期只显示「旧约（删除线）→ 新约」一次，没改期就一行；时间 / 地点只补约定原文里没写的部分。 */
export const meetRoute = pin => (pin ? `<div class="lv-route">${pin.was ? `<del>${esc(pin.was)}</del>${icon('arrow', 16)}` : ''}<strong>${esc(pin.text)}</strong>${pin.extra ? `<small>${esc(pin.extra)}</small>` : ''}</div>` : '');
export const meetPreviewHeader = (contact, routeText = '') => `<div class="lv-meethead"><small>手札　/　${esc(shownName(contact))}</small><h1>线下模式${icon('book', 26)}</h1></div>${routeText ? `<div class="lv-route"><span>${routeText}</span></div>` : ''}`;

export { icon };
