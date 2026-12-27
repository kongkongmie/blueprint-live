const CAPSULE_GAP = 8;
const CAPSULE_DEFAULT_GAP = 20;
const CAPSULE_NARROW_GAP = 76;
const DRAG_THRESHOLD = 5;

export function createCapsule({ $, api, privacy, live, hostWin, hostDoc, state }, { handset, overlay, notices, getRouting, getDisplay }) {
    const { fitHandset, place } = handset;
    const { sheetOpen } = overlay;
    const { phoneOpened } = notices;
    let outsidePress = null;
    let watchingOutside = false;
    let holdTimer = null;

    const capsuleEl = () => state.slots?.capsuleEl ?? $('.lv-capsule');
    const visibleDesktopCapsule = () => state.root?.dataset.device === 'desktop' && state.root.dataset.collapsed === 'yes' ? capsuleEl() : null;

    function capsuleBounds(capsule) {
        const { width, height } = capsule.getBoundingClientRect();
        return {
            right: Math.max(CAPSULE_GAP, state.win.innerWidth - width - CAPSULE_GAP),
            bottom: Math.max(CAPSULE_GAP, state.win.innerHeight - height - CAPSULE_GAP),
        };
    }
    function placeCapsule(capsule, left, top, bounds = capsuleBounds(capsule)) {
        capsule.style.left = `${Math.max(CAPSULE_GAP, Math.min(bounds.right, left))}px`;
        capsule.style.top = `${Math.max(CAPSULE_GAP, Math.min(bounds.bottom, top))}px`;
        capsule.style.right = 'auto';
        capsule.style.bottom = 'auto';
    }
    function fitCapsule() {
        const capsule = visibleDesktopCapsule();
        if (!capsule) return;
        const bounds = capsuleBounds(capsule);
        if (state.capsuleDrag?.moved) {
            const { left, top } = capsule.getBoundingClientRect();
            placeCapsule(capsule, left, top, bounds);
        } else if (state.capsuleDock) {
            const left = state.capsuleDock.side === 'left' ? CAPSULE_GAP : bounds.right;
            placeCapsule(capsule, left, state.capsuleDock.yRatio * state.win.innerHeight, bounds);
        } else {
            const inset = CAPSULE_DEFAULT_GAP - CAPSULE_GAP;
            // 窄窗口默认避开酒馆底部输入区；显式拖拽停靠仍优先。
            const verticalInset = state.win.innerWidth <= 650 ? CAPSULE_NARROW_GAP - CAPSULE_GAP : inset;
            placeCapsule(capsule, bounds.right - inset, bounds.bottom - verticalInset, bounds);
        }
    }
    // 仅旁听宿主的指针事件。拖选后即使松手回到起点，也不再算点击。
    function isOutside(e) {
        return !state.drag && !sheetOpen() && !$('.lv-handset')?.contains(e.target) && !capsuleEl()?.contains(e.target);
    }
    function onOutsidePointer(e) {
        if (e.type === 'pointerdown') {
            outsidePress = e.button === 0 && e.isPrimary !== false && isOutside(e)
                ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
            return;
        }
        if (!outsidePress || outsidePress.id !== e.pointerId) return;
        const moved = Math.hypot(e.clientX - outsidePress.x, e.clientY - outsidePress.y) >= DRAG_THRESHOLD;
        if (e.type === 'pointermove' && !moved) return;
        outsidePress = null;
        if (e.type === 'pointerup' && !moved && isOutside(e)) {
            collapse(false);
            state.outsideCollapsedAt = Date.now();
        }
    }
    function watchOutside(active) {
        outsidePress = null;
        if (state.root.dataset.device !== 'desktop' || active === watchingOutside) return;
        watchingOutside = active;
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
            if (active) state.doc.addEventListener(type, onOutsidePointer, { capture: true, passive: true });
            else state.doc.removeEventListener(type, onOutsidePointer, { capture: true });
        }
    }
    function expand() {
        live.floorVisits?.wake();
        closeCapsuleMenu();
        const wasCollapsed = state.root.dataset.collapsed === 'yes';
        state.root.dataset.collapsed = 'no';
        if (wasCollapsed && privacy.status().hasPasscode) {
            privacy.lock();
            getRouting().render();
        }
        watchOutside(true);
        fitHandset();
        if (wasCollapsed && !privacy.isLocked()) state.pack?.onOpen?.(getRouting().appApi());
        phoneOpened();
    }
    function collapse(focusCapsule = true) {
        if (!state.root) return;
        if (getDisplay().pip.active) { getDisplay().pip.close(); return; }
        if (state.root.dataset.display === 'fullscreen') return;
        getDisplay().pip.close(); // 用户在浏览器完成弹窗前收起时，取消这次切换
        watchOutside(false);
        state.editingViewport = null;
        state.drag = null;
        state.root.dataset.collapsed = 'yes';
        privacy.close();
        fitCapsule();
        if (focusCapsule) capsuleEl()?.focus?.({ preventScroll: true });
    }

    function onPointerDown(e) {
        const capsule = visibleDesktopCapsule();
        if (capsule?.contains(e.target)) {
            if (e.button !== 0 || e.isPrimary === false || state.capsuleDrag) return;
            state.suppressCapsuleClick = false;
            const { left, top } = capsule.getBoundingClientRect();
            state.capsuleDrag = { capsule, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, left, top, moved: false };
            capsule.setPointerCapture?.(e.pointerId);
            if (getDisplay().canPop()) holdTimer = hostWin.setTimeout(() => {
                holdTimer = null;
                state.suppressCapsuleClick = true;
                openCapsuleMenu();
            }, 550);
            return;
        }
        const handle = e.target.closest?.('.lv-status');
        const device = $('.lv-handset');
        if (handle && device && !state.root.dataset.display && state.root.dataset.device === 'desktop' && state.root.dataset.keyboard !== 'yes' && !e.target.closest('button')) {
            const r = device.getBoundingClientRect();
            state.drag = { x: e.clientX - r.left, y: e.clientY - r.top, device };
            handle.setPointerCapture?.(e.pointerId);
        }
    }
    function onPointerMove(e) {
        if (state.drag) place(state.drag.device, e.clientX - state.drag.x, e.clientY - state.drag.y);
        if (!state.capsuleDrag || state.capsuleDrag.pointerId !== e.pointerId || state.capsuleDrag.capsule !== visibleDesktopCapsule()) return;
        const { capsule, startX, startY, left, top, moved } = state.capsuleDrag;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) <= DRAG_THRESHOLD) return;
        cancelHold();
        if (state.capsuleMenu) return;
        state.capsuleDrag.moved = true;
        capsule.dataset.dragging = 'yes';
        placeCapsule(capsule, left + dx, top + dy);
    }
    function endCapsuleDrag(e, released) {
        if (!state.capsuleDrag || state.capsuleDrag.pointerId !== e.pointerId) return;
        cancelHold();
        const { capsule, moved } = state.capsuleDrag;
        state.capsuleDrag = null;
        if (!moved) return;
        if (released) {
            const { left, top } = capsule.getBoundingClientRect();
            const { right } = capsuleBounds(capsule);
            state.capsuleDock = {
                side: left - CAPSULE_GAP < right - left ? 'left' : 'right',
                yRatio: top / state.win.innerHeight,
            };
            state.suppressCapsuleClick = true;
            api.updateSettings({ appearance: { capsuleDock: state.capsuleDock } }).catch(error => {
                live.kernel.logger.warn?.('[蓝图Live] 小手机图标停靠位置保存失败', error);
            });
        }
        fitCapsule();
        delete capsule.dataset.dragging;
    }
    function onPointerUp(e) {
        state.drag = null;
        onPointerMove(e);
        endCapsuleDrag(e, state.capsuleDrag?.capsule === visibleDesktopCapsule());
    }
    function onPointerCancel(e) {
        state.drag = null;
        endCapsuleDrag(e, false);
    }
    function onCapsuleClick(e) {
        // 键盘激活的 click.detail 为 0。下次按下也会清掉浏览器未派发的尾随点击。
        if (!state.suppressCapsuleClick || e.detail === 0 || !capsuleEl()?.contains(e.target)) return;
        state.suppressCapsuleClick = false;
        e.preventDefault();
        e.stopImmediatePropagation();
    }
    function cancelHold() {
        hostWin.clearTimeout(holdTimer);
        holdTimer = null;
    }
    function closeCapsuleMenu(restore = false) {
        if (!state.capsuleMenu) return;
        hostDoc.removeEventListener('pointerdown', dismissCapsuleMenu, { capture: true });
        state.capsuleMenu.remove();
        state.capsuleMenu = null;
        if (restore) capsuleEl()?.focus?.({ preventScroll: true });
    }
    function dismissCapsuleMenu(e) {
        if (!state.capsuleMenu?.contains(e.target) && !capsuleEl()?.contains(e.target)) closeCapsuleMenu();
    }
    function openCapsuleMenu() {
        const capsule = visibleDesktopCapsule();
        if (!capsule || !getDisplay().canPop()) return;
        cancelHold();
        closeCapsuleMenu();
        const { left, top, bottom } = capsule.getBoundingClientRect();
        state.capsuleMenu = hostDoc.createElement('div');
        state.capsuleMenu.className = 'lv-capsule-menu';
        state.capsuleMenu.innerHTML = '<button type="button" data-act="pop-window">弹出为独立小窗</button>';
        state.capsuleMenu.style.left = `${Math.max(8, Math.min(left, hostWin.innerWidth - 196))}px`;
        state.capsuleMenu.style.top = `${top > 66 ? top - 54 : bottom + 8}px`;
        state.root.appendChild(state.capsuleMenu);
        hostDoc.addEventListener('pointerdown', dismissCapsuleMenu, { capture: true, passive: true });
        state.capsuleMenu.querySelector('button').focus({ preventScroll: true });
    }
    function onCapsuleContext(e) {
        if (!getDisplay().canPop() || !visibleDesktopCapsule()?.contains(e.target)) return;
        e.preventDefault();
        openCapsuleMenu();
    }

    return { capsuleEl, fitCapsule, watchOutside, expand, collapse, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onCapsuleClick, onCapsuleContext, cancelHold, closeCapsuleMenu };
}
