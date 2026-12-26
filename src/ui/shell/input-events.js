export const SHELL_OPS = new Set(['go', 'back', 'close', 'mode', 'collapse', 'expand', 'lock', 'pop-window']);

export function createInputEvents({ $, privacy, state }, { routing, capsule, overlay, appearance, getDisplay }) {
    const { navigate, enterDesktop } = routing;
    const { expand, collapse, closeCapsuleMenu } = capsule;
    const { closeSheet } = overlay;
    const { savePrefs } = appearance;

    // ———— 事件委托（只处理 SHELL_OPS；其余由各页面自己的 el 上接）
    function onClick(e) {
        const b = e.target.closest?.('[data-act]');
        if (b && !b.disabled) {
            const [op, ...rest] = b.dataset.act.split(':');
            if (op === 'back' && e.defaultPrevented) return; // 弹层自己接了「取消 / 返回」，别再翻到上一页
            if (SHELL_OPS.has(op)) { handleShellOp(op, rest.join(':')); return; }
        }
        if (e.target.classList?.contains('lv-scrim')) closeSheet();
    }
    function handleShellOp(op, arg) {
        switch (op) {
            case 'go': navigate(arg); break;
            case 'back': navigate(state.previous || 'home'); break;
            case 'close': closeSheet(); break;
            case 'mode': savePrefs({ mode: state.mode === 'night' ? 'day' : 'night' }); state.modeOverride = null; break;
            case 'collapse': collapse(); break;
            case 'expand':
                void enterDesktop();
                expand();
                if (!privacy.isLocked()) $('.lv-status [data-act="collapse"]')?.focus?.({ preventScroll: true });
                break;
            case 'lock': privacy.lock(); navigate('lock'); break;
            case 'pop-window': closeCapsuleMenu(); void enterDesktop(); void getDisplay().pip.open(); break;
            default:
        }
    }
    function onKeydown(e) {
        const box = $('.lv-sheet');
        if (e.key === 'Escape' && state.capsuleMenu) {
            e.preventDefault();
            closeCapsuleMenu(true);
            return;
        }
        if (e.key === 'Escape' && !e.isComposing && state.root.dataset.collapsed !== 'yes') {
            e.preventDefault();
            e.stopPropagation();
            if (box) closeSheet();
            else collapse();
        }
        if (e.key === 'Tab' && box) {
            // 藏起来的、Tab 停不到的不算头尾，否则焦点会漏出弹层。
            const f = [...box.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]')]
                .filter(node => node.tabIndex !== -1 && (node.checkVisibility?.({ visibilityProperty: true }) ?? !node.closest?.('[hidden]')));
            if (!f.length) { e.preventDefault(); return; }
            const active = state.doc.activeElement;
            if (e.shiftKey && [f[0], box].includes(active)) { e.preventDefault(); f.at(-1).focus(); }
            else if (!e.shiftKey && active === f.at(-1)) { e.preventDefault(); f[0].focus(); }
        }
    }
    function onWindowKeydown(e) {
        // 解锁或页面重绘移走焦点后，Esc 仍能在独立窗体里关闭弹层或收回。
        if (e.key === 'Escape' && !state.root.contains(e.target)) onKeydown(e);
    }

    return { onClick, onKeydown, onWindowKeydown };
}
