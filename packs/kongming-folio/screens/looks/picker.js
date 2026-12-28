// 选气泡和头像框：外观页和某位联系人共用同一排格子。格子里就是真的气泡和真的头像框。
import { NO_FRAME, OWN, lookFor } from '../../../../src/apps/kit.js';
import { btn, esc, messageBubble, portrait } from '../../parts.js';
import { BUBBLES, bubbleAttr, skinClass } from '../../looks/bubbles.js';
import { FRAMES, frameArt } from '../../looks/frames.js';
import { recipeAttrs, advancedAttrs, stickerHTML } from '../../looks/bubble-design.js';

const cell = (act, art, name, on) => btn(act, `<span class="lv-lookart">${art}</span><small>${esc(name)}</small>`, 'lv-lookcell' + (on ? ' lv-selected' : ''));
const sample = (id, side, saved=null) => `<span class="lv-msg lv-${side === 'me' ? 'mine' : 'theirs'}"${bubbleAttr(saved?OWN:id)}${saved?' data-bubble-saved':''}${recipeAttrs(saved?.design?.[side]??saved?.design?.[side==='me'?'ta':'me'])}><span class="lv-bubble ${skinClass(saved?OWN:id)}"${advancedAttrs(saved?.css?.[side])}>好呀${stickerHTML(saved?.design?.[side])}</span></span>`;

/** on = 现在选着的编号；follow = 「跟着外观」那格的字，外观页不给。 */
export function bubbleGrid(side, on, { follow = '', styles = [] } = {}) {
    return `<div class="lv-lookgrid" role="group" aria-label="气泡">${follow ? btn('bub:', follow, 'lv-lookfollow' + (on ? '' : ' lv-selected')) : ''}${BUBBLES.map(b => cell('bub:' + b.id, sample(b.id, side), b.name, b.id === on)).join('')}`
        + cell('bub:' + OWN, sample(OWN, side), '自己做', on === OWN) + styles.map(s=>cell('bub:'+s.id,sample(s.id,side,s),s.name,s.id===on)).join('') + '</div>';
}
export function frameGrid(face, on, { follow = '' } = {}) {
    const bare = face.replace(/<i class="lv-frame"[\s\S]*?<\/i>/, '');
    const wear = art => bare.replace(/<\/span>$/, art + '</span>');
    return `<div class="lv-lookgrid" role="group" aria-label="头像框">${follow ? btn('frame:', follow, 'lv-lookfollow' + (on ? '' : ' lv-selected')) : ''}${cell('frame:' + NO_FRAME, bare, '不要', on === NO_FRAME)}`
        + FRAMES.map(f => cell('frame:' + f.id, wear(frameArt(f.id)), f.name, f.id === on)).join('') + '</div>';
}

/** 两三句真的消息，换了款立刻看得见。 */
export function stage(ctx, contact) {
    const { data, theme } = ctx;
    const me = data.getUserProfile?.()?.avatar ?? '', ta = contact ? data.getContactAvatar?.(contact.id) ?? '' : '';
    const say = (side, id, text, more = {}) => messageBubble({ mine: side === 'me', continued: false, msg: { id: 'look-' + id, kind: 'text', from: side === 'me' ? 'me' : 'ta', text }, ...more },
        { readOnly: true, contact: contact ?? 'TA', contactAvatar: ta, userAvatar: me, look: lookFor(theme.prefs, side, contact) });
    return `<div class="lv-lookstage" aria-label="聊天预览" inert>${say('ta', 1, '书店今晚关得早，要不要绕过来坐坐？')}${say('ta', 2, '灯给你留着。', { continued: true })}${say('me', 3, '好，我把地图带过去。')}</div>`;
}
export const faceOf = (data, contact) => (contact ? portrait(contact, '', data.getContactAvatar?.(contact.id) ?? '') : portrait('me', '', data.getUserProfile?.()?.avatar ?? ''));
