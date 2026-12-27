// 外链的退路：有些套壳酒馆（如 Pake）不开外部浏览器，target="_blank" 点了没反应，扩展也没法强开。
import { safeHttpUrl } from '../media/sanitize.js';

export const COPIED_OUTSIDE = '链接已复制，去浏览器打开';

/** 复制网址。复制不了就把网址放进 status 里选中，让人手动复制。 */
export async function copyLink(el, url, status, done = COPIED_OUTSIDE) {
    const doc = el.ownerDocument;
    try {
        await doc.defaultView.navigator.clipboard.writeText(url);
    } catch {
        const field = doc.createElement('textarea');
        field.value = url;
        field.readOnly = true;
        field.setAttribute('aria-label', '链接网址');
        status.replaceChildren('复制不了，请手动复制下面的网址', field);
        field.focus();
        field.select();
        let copied = false;
        try { copied = doc.execCommand('copy'); } catch { /* http 页面也可能整个不让复制 */ }
        if (!copied) return false;
    }
    status.textContent = done;
    return true;
}

/** 手机里任何外链被点时，底下给一条「复制链接」；页面自己接走的点击（进阅读页）不管。不拦默认行为。 */
export function createOutsideLinks({ state }) {
    let bar = null, timer = null;
    function dismiss() {
        if (!bar) return;
        state.win.clearTimeout(timer);
        bar.remove();
        bar = null;
    }
    function make(tag, props) { return Object.assign(state.doc.createElement(tag), props); }
    function onClick(e) {
        // 点了别处的按钮（翻页、关弹层）就收起。
        if (bar && !bar.contains(e.target) && e.target.closest?.('[data-act]')) dismiss();
        if (e.defaultPrevented) return;
        // data-outside="own"：那一页自己带着「复制链接」。
        const link = e.target.closest?.('a[target="_blank"]:not([data-outside="own"])');
        const url = link && safeHttpUrl(link.href);
        const holder = state.slots?.toastEl?.parentElement;
        if (!url || !holder) return;
        dismiss();
        bar = make('div', { className: 'lv-outlink' });
        const status = make('span', { textContent: '没打开的话，复制链接去浏览器' });
        status.setAttribute('role', 'status');
        const copy = make('button', { type: 'button', className: 'lv-btn lv-paperbtn', textContent: '复制链接' });
        const close = make('button', { type: 'button', className: 'lv-btn lv-link', textContent: '关闭' });
        const own = bar;
        copy.addEventListener('click', async () => {
            state.win.clearTimeout(timer);
            if (await copyLink(own, url, status) && bar === own) timer = state.win.setTimeout(dismiss, 4000);
        });
        close.addEventListener('click', dismiss);
        bar.append(status, copy, close);
        holder.appendChild(bar);
        timer = state.win.setTimeout(dismiss, 12000);
    }
    return { onClick, dismiss };
}
