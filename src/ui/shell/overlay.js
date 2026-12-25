export const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function createOverlay({ privacy, state }) {
    let sheetTrigger = null;
    function sheet(html, opts = {}) {
        if (!state.slots || privacy.isLocked()) return null;
        // 操作面板会占用底部，清掉上一操作留下的短提示，避免覆盖正文。
        state.slots.toastEl?.classList.remove('lv-show');
        if (!state.slots.overlayEl.childElementCount) sheetTrigger = state.doc.activeElement;
        state.slots.pageEl.inert = true;
        state.slots.overlayEl.innerHTML = `<div class="lv-scrim"><section tabindex="-1" class="lv-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(opts.ariaLabel || '操作面板')}"><i class="lv-handle"></i></section></div>`;
        const el = state.slots.overlayEl.querySelector('.lv-sheet');
        if (typeof html === 'function') html(el, closeSheet); else el.insertAdjacentHTML('beforeend', html);
        opts.wire?.(el, closeSheet);
        el.focus({ preventScroll: true });
        return el;
    }
    function closeSheet(restore = true) {
        if (!state.slots) return;
        state.slots.overlayEl.replaceChildren();
        state.slots.pageEl.inert = false;
        if (restore) sheetTrigger?.focus?.({ preventScroll: true });
        sheetTrigger = null;
    }
    const sheetOpen = () => !!state.slots?.overlayEl.childElementCount;

    return { sheet, closeSheet, sheetOpen };
}
