import { pipScale } from '../independent-display.js';

const HANDSET_GAP = 10;

export function createHandset({ $, query, state }) {
    // ———— 布局（任何窗口默认保持桌面手机框外观；仅显式 ?device=mobile 时切全屏模式）
    function detectDevice() {
        if (state.root?.dataset.display === 'pip') return 'desktop';
        return state.root?.dataset.display === 'fullscreen' || query.get('device') === 'mobile' ? 'mobile' : 'desktop';
    }
    function fitHandset() {
        const frame = $('.lv-handset');
        if (!frame) return;
        if (state.root.dataset.display === 'pip') {
            delete state.root.dataset.keyboard;
            frame.style.setProperty('--lv-device-scale', pipScale(state.win.innerWidth, state.win.innerHeight));
            return;
        }
        const desktop = state.root.dataset.device === 'desktop';
        const viewport = state.win.visualViewport;
        const height = Math.min(state.win.innerHeight, viewport?.height ?? state.win.innerHeight);
        // 键盘可能只压缩可视视口，也可能连布局视口一起压缩。保持输入前的字号和宽度。
        const typing = state.editingViewport && state.editingViewport.width === state.win.innerWidth && height < state.editingViewport.height - 60;
        const normalHeight = typing ? state.editingViewport.height : state.win.innerHeight;
        const scale = desktop ? Math.max(0.3, Math.min(1, (normalHeight - 2 * HANDSET_GAP) / 810, (state.win.innerWidth - 2 * HANDSET_GAP) / 394)) : 1;
        if (typing) {
            state.root.dataset.keyboard = 'yes';
            const available = desktop ? Math.min(810, (height - 12) / scale) : height;
            state.root.style.setProperty('--lv-input-height', `${available}px`);
            state.root.style.setProperty('--lv-input-top', `${(viewport?.offsetTop ?? 0) + (height - available * scale) / 2}px`);
        } else {
            delete state.root.dataset.keyboard;
            state.root.style.removeProperty('--lv-input-height');
            state.root.style.removeProperty('--lv-input-top');
            if (state.editingViewport && !state.doc.activeElement?.matches?.('input, textarea, [contenteditable="true"]')) state.editingViewport = null;
        }
        if (!desktop) return;
        frame.style.setProperty('--lv-device-scale', scale);
        if (!typing && frame.style.left && state.root.dataset.collapsed !== 'yes') place(frame, parseFloat(frame.style.left), parseFloat(frame.style.top));
    }
    function onFocusIn(e) {
        if (!e.target.matches?.('input, textarea, [contenteditable="true"]')) return;
        if (state.root.dataset.keyboard !== 'yes') state.editingViewport = { width: state.win.innerWidth, height: state.win.innerHeight };
        fitHandset();
    }
    function onFocusOut(e) {
        // 点发送或收起时，先等键盘退场再恢复布局，避免按钮在按下和松手之间移走。
        if (!state.editingViewport || state.root.dataset.keyboard === 'yes' || e.relatedTarget?.matches?.('input, textarea, [contenteditable="true"]')) return;
        state.editingViewport = null;
        fitHandset();
    }
    function place(frame, x, y) {
        const b = frame.getBoundingClientRect();
        frame.style.left = `${Math.max(HANDSET_GAP, Math.min(state.win.innerWidth - b.width - HANDSET_GAP, x))}px`;
        frame.style.top = `${Math.max(HANDSET_GAP, Math.min(state.win.innerHeight - b.height - HANDSET_GAP, y))}px`;
        frame.style.right = 'auto';
        frame.style.transform = 'none';
    }

    return { detectDevice, fitHandset, place, onFocusIn, onFocusOut };
}
