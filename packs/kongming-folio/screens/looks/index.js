// 外观页的「气泡和头像框」一节，联系人单独换的弹层，以及「我的信息」里的入口。
import { NO_FRAME, OWN, PLAIN_LOOKS, bubbleOn, cleanDress, isBubbleStyle, lookFor, pickBubble, pickFrame, shownName } from '../../../../src/apps/kit.js';
import { btn, esc } from '../../parts.js';
import { wearFrame } from '../../looks/frames.js';
import { showError, wire } from '../shared.js';
import { openOwn } from './own.js';
import { bubbleGrid, faceOf, frameGrid, stage } from './picker.js';

let side = 'me'; // 正在挑谁的，翻页回来还在原处
const somebody = data => data.getContacts?.().find(c => !c.isBrain && c.kind !== 'group') ?? null;
const tabs = () => `<div class="lv-looktabs" role="group" aria-label="给谁挑">${[['me', '我的'], ['ta', 'TA 的']].map(([id, name]) => btn('look-side:' + id, name, 'lv-looktab' + (id === side ? ' lv-selected' : ''))).join('')}</div>`;

export function looksSection(ctx) {
    const { data, theme, ui } = ctx, prefs = theme.prefs, ta = somebody(data);
    const changed = Object.entries(PLAIN_LOOKS).some(([k, v]) => prefs[k] !== v);
    const save = patch => theme.updateAppearance(patch);
    return {
        html: `<section class="lv-pref lv-looks"><h3>气泡和头像框</h3>${stage(ctx, ta && { ...ta, dress: undefined })}${tabs()}
            ${bubbleGrid(side, bubbleOn(prefs, side), {styles:prefs.bubbleStyles})}
            ${frameGrid(faceOf(data, side === 'me' ? null : ta ?? { id: 'TA', name: 'TA' }), lookFor(prefs, side).frame || NO_FRAME)}
            ${changed ? btn('look-reset', '恢复默认', 'lv-link') : ''}</section>`,
        handlers: {
            'look-side': id => { side = id; ui.refresh(); },
            // 「自己写」每次都翻开来，写好存了才换上
            bub: id => (id === OWN ? openOwn(ctx, side, ta && { ...ta, dress: undefined }) : save(pickBubble(prefs, side, id))),
            frame: id => save(pickFrame(side, id)),
            'look-reset': () => save({ ...PLAIN_LOOKS }),
        },
    };
}

/** 某位联系人单独换：只管 TA 那一边。 */
export function openDress(ctx, id, done) {
    const { data, ui } = ctx;
    const sheet = ui.sheet('', { ariaLabel: '气泡和头像框' });
    if (!sheet) return;
    const paint = () => {
        const contact = data.getContact(id), own = cleanDress(contact.dress), top = sheet.scrollTop;
        const body = sheet.querySelector('.lv-looks') ?? sheet.appendChild(sheet.ownerDocument.createElement('div'));
        body.className = 'lv-looks';
        body.innerHTML = `<h2>${esc(shownName(contact))}的气泡和头像框</h2>${stage(ctx, contact)}
            ${bubbleGrid('ta', isBubbleStyle(own.bubble) && !ctx.theme.prefs.bubbleStyles?.some(s=>s.id===own.bubble) ? 'soft' : own.bubble ?? '', { follow: '气泡跟着外观', styles:ctx.theme.prefs.bubbleStyles })}${frameGrid(faceOf(data, contact), own.frame ?? '', { follow: '头像框跟着外观' })}
            <div class="lv-sheetactions">${btn('done', '好了', 'lv-primary')}</div>`;
        sheet.scrollTop = top;
    };
    const save = async patch => {
        try { await data.setContactDress(id, patch); if (sheet.isConnected) paint(); }
        catch (error) { showError(ctx, error); }
    };
    paint();
    wire(sheet, { bub: v => (v === OWN ? openOwn(ctx,'ta',data.getContact(id),{contactId:id,done}) : save({ bubble: v })), frame: v => save({ frame: v }), done: () => { ui.closeSheet(); done?.(); } });
}

/** 资料页：头像戴上框，添一行入口。 */
export const dressRow = action => action('dress', '气泡和头像框');
export function wearOn(el, ctx, contact = null) {
    const face = el.querySelector?.(contact ? '.lv-who .lv-portrait' : '.lv-info-current .lv-portrait');
    wearFrame(face, lookFor(ctx.theme?.prefs, contact ? 'ta' : 'me', contact).frame);
}
/** 「我的信息」：去外观页挑，停在「我的」。 */
export function openMine(ctx) { side = 'me'; ctx.ui.navigate('diy'); }
