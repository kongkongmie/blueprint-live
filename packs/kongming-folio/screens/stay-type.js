// 空明手札 · 一起待着里打字：平时只有底下一枚小笔，点开才出现输入框，发完就收起来。
import { btn, esc, icon } from '../parts.js';

export const typeKey = btn('type', icon('edit', 18), 'lv-staytypekey', '打字说一句');
export const typeForm = `<div class="lv-stayme" aria-live="polite" hidden></div>
    <form class="lv-staytype" hidden>${btn('untype', icon('down', 18), 'lv-iconbtn', '收起')}
    <input name="text" aria-label="打字说一句" placeholder="跟 TA 说一句" maxlength="200" autocomplete="off" enterkeyhint="send">
    <button type="submit" class="lv-btn lv-send" aria-label="发出去">${icon('send', 18)}</button></form>`;

/** api 是 data.stay；返回 { paint, handlers, submit }，交给页面的 wire。没发完的字留在框里，收起再点开还在。 */
export function stayTyping(el, api, { current, fail }) {
    const $ = selector => el.querySelector(selector);
    const form = () => $('.lv-staytype');
    let shown = '';
    function show(on) {
        form().hidden = !on;
        $('.lv-staypage > footer').hidden = on;
        if (on) form().elements.text.focus(); else form().elements.text.blur();
    }
    function paint() {
        const s = current(), can = s?.phase === 'running' && !s.paused, talk = can ? s.talk : null;
        if (!can && !form().hidden) show(false);
        const next = !talk ? '' : talk.error
            ? `<p data-error>没发出去：${esc(talk.error)}</p><p>${esc(talk.failed.join(' / '))}</p>${btn('resend', icon('refresh', 14) + '重发', 'lv-stayresend')}`
            : talk.waiting.length ? `<p>我：${esc(talk.waiting.join(' / '))}</p>` : '';
        if (next === shown) return;
        shown = next;
        $('.lv-stayme').innerHTML = next;
        $('.lv-stayme').hidden = !next;
    }
    // 输入法选词时的回车不算发送。
    form().onkeydown = e => { if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) e.preventDefault(); };
    return {
        paint,
        handlers: {
            type: () => show(true),
            untype: () => show(false),
            resend: () => api.resend().then(paint, fail),
        },
        async submit() {
            const input = form().elements.text, text = input.value.trim();
            if (!text) return;
            input.value = '';
            show(false);
            try { await api.say(text); } catch (error) { input.value = text; fail(error); }
            paint();
        },
    };
}
