// 「接口」页三段共用的几块：段落外框、可点的一行、底部按钮排。
import { btn, esc, icon } from '../../parts.js';

export const section = (key, title, body) => `<section class="lv-setblock lv-ports" data-lines="${key}" tabindex="-1"><h3>${title}</h3>${body}</section>`;

/** 一条填过的线路：整行点了就切过去；edit 有值时右边另有「改」。 */
export function pickRow({ act, title, note, on, edit = '', locked = false }) {
    const main = btn(act, `<i class="lv-linemark" aria-hidden="true">${on ? icon('check', 14) : ''}</i><span><b>${esc(title)}</b>${note ? `<small>${esc(note)}</small>` : ''}</span>`, 'lv-linepick')
        .replace('<button ', `<button aria-pressed="${on}" ${locked ? 'disabled ' : ''}`);
    return `<div class="lv-lineitem" data-on="${on}">${main}${edit ? btn(edit, '改', 'lv-lineedit', `改 ${title}`) : ''}</div>`;
}
export const pickList = rows => (rows.length ? `<div class="lv-linelist" role="group">${rows.join('')}</div>` : '');
export const foot = (...buttons) => `<div class="lv-linefoot">${buttons.filter(Boolean).join('')}</div>`;

/** 独立网页版的聊天和识图在手札里管。 */
export const bookButton = '<button type="button" class="lv-btn lv-paperbtn" data-local-book="lines">去手札改</button>';

/** 删东西点两下：第一下只换个字。 */
export function sure(button, text = '再点一次就删') {
    if (button.dataset.sure) return true;
    button.dataset.sure = '1';
    button.textContent = text;
    return false;
}
