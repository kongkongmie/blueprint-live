// 写一张文字表情：边写边看样子，发出去就是一张表情。
import { btn } from '../../parts.js';
import { wordCard } from '../../word-card.js';
import { sendSticker } from './sticker-picker.js';

export function openWordSticker(page) {
    page.ctx.ui.sheet(`<form class="lv-richform lv-wordform"><h2>文字表情</h2><div data-sample>${wordCard('猫猫叹气')}</div>
        <label class="lv-field">描述<input name="words" maxlength="60" autocomplete="off" placeholder="猫猫叹气" required></label>
        <div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">发送</button></div></form>`, {
        ariaLabel: '文字表情',
        wire: (sheet, close) => {
            const form = sheet.querySelector('form'), input = form.elements.words, submit = form.querySelector('[type=submit]');
            input.oninput = () => { form.querySelector('[data-sample]').innerHTML = wordCard(input.value.trim() || input.placeholder); };
            form.onsubmit = async e => {
                e.preventDefault();
                if (submit.disabled || !input.value.trim()) return;
                submit.disabled = true;
                const sent = sendSticker(page, { kind: 'sticker', sticker: input.value, words: true });
                close();
                await sent;
            };
            input.focus();
        },
    });
}
