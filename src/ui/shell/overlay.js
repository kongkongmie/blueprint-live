export const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function createOverlay({ privacy, state }) {
    let sheetTrigger = null;
    let onClose;
    let serial = 0; // 现在挂着的是第几张弹层
    function sheet(html, opts = {}) {
        if (!state.slots || privacy.isLocked()) return null;
        onClose?.();
        onClose = opts.onClose;
        // 操作面板会占用底部，清掉上一操作留下的短提示，避免覆盖正文。
        state.slots.toastEl?.classList.remove('lv-show');
        if (!state.slots.overlayEl.childElementCount) sheetTrigger = state.doc.activeElement;
        state.slots.pageEl.inert = true;
        state.slots.overlayEl.innerHTML = `<div class="lv-scrim"><section tabindex="-1" class="lv-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(opts.ariaLabel || '操作面板')}"><i class="lv-handle"></i></section></div>`;
        const el = state.slots.overlayEl.querySelector('.lv-sheet');
        // 交给弹层自己的 close 只关它自己：保存慢的时候，旧回调回来别关掉后开的那张。
        const mine = ++serial;
        const close = restore => { if (mine === serial) closeSheet(restore); };
        if (typeof html === 'function') html(el, close); else el.insertAdjacentHTML('beforeend', html);
        opts.wire?.(el, close);
        el.focus({ preventScroll: true });
        return el;
    }
    function closeSheet(restore = true) {
        if (!state.slots) return;
        serial++;
        onClose?.();
        onClose = null;
        state.slots.overlayEl.replaceChildren();
        state.slots.pageEl.inert = false;
        if (restore) sheetTrigger?.focus?.({ preventScroll: true });
        sheetTrigger = null;
    }
    const sheetOpen = () => !!state.slots?.overlayEl.childElementCount;

    return { sheet, closeSheet, sheetOpen };
}
