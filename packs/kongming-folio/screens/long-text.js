// 长的设定文字先收起四行，点一下展开；短的照常显示。
import { esc } from '../parts.js';

const isLong = text => text.length > 110 || text.split('\n').length > 5;

export function longText(value) {
    const text = String(value ?? '').trim();
    if (!text) return '';
    return isLong(text) ? `<details class="lv-longtext"><summary><p>${esc(text)}</p><b aria-hidden="true"></b></summary></details>` : `<p>${esc(text)}</p>`;
}
