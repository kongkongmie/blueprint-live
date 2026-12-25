import { createPictureInPicture, enableSafeArea, isFullscreenPhone, phoneUrl, supportsPictureInPicture } from '../independent-display.js';
import { escapeHtml } from './overlay.js';

export function createDisplay({ api, privacy, hostWin, hostDoc, baseUrl, state }, { routing, capsule, handset, overlay, notices, input }) {
    const { runCleanups, appApi, render, enterDesktop } = routing;
    const { watchOutside, expand, collapse, fitCapsule, cancelHold, closeCapsuleMenu } = capsule;
    const { detectDevice, fitHandset } = handset;
    const { closeSheet } = overlay;
    const { toast } = notices;
    const { onWindowKeydown } = input;

    const displayUrl = fullscreen => phoneUrl(hostWin.location.href, fullscreen);
    const canPop = () => api.isEnabled() && !state.root?.dataset.display && state.root?.dataset.device === 'desktop' && supportsPictureInPicture(hostWin);
    const pip = createPictureInPicture({ win: hostWin, canOpen: canPop, attach: attachWindow, detach: detachWindow,
        onError: () => { expand(); toast('无法打开独立小窗，请再点一次试试'); } });

    const onResize = () => { if (!state.root) return; fitHandset(); fitCapsule(); };

    function displaySettings() {
        if (api.capabilities?.floor === false) return '';
        if (!api.isEnabled() || !hostWin.location?.href) return '';
        return '<section class="lv-display-settings"><h3>独立显示</h3><div class="lv-display-actions">'
            + (canPop() ? '<button type="button" class="lv-display-action" data-act="pop-window">弹出为独立小窗</button>' : '')
            + '<button type="button" class="lv-display-action" data-act="go:add-to-home">添加到主屏幕</button></div></section>';
    }

    function renderHomeScreenHelp(el) {
        const fullscreen = state.root.dataset.display === 'fullscreen';
        el.innerHTML = `<div class="lv-display-help lv-scroll">
            <button type="button" class="lv-display-action" data-act="go:settings">返回设置</button>
            <h1>添加到主屏幕</h1>
            <p>从主屏幕打开蓝图 Live，手机会铺满浏览器窗口。</p>
            ${fullscreen ? '' : `<a class="lv-display-action" ${pip.active ? 'target="_blank" rel="noopener" ' : ''}href="${escapeHtml(displayUrl(true))}">打开手机全屏地址</a>`}
            <ol>
                <li><h2>iPhone · Safari</h2><p>打开手机全屏地址。点<span>「分享」</span>，再选<span>「添加到主屏幕」</span>。如有<span>「作为网页 App 打开」</span>，开启后点<span>「添加」</span>。</p></li>
                <li><h2>Android · Chrome</h2><p>打开手机全屏地址。点右上角「⋮」，在<span>「添加到主屏幕」</span>或<span>「安装和创建快捷方式」</span>里选<span>「创建快捷方式」</span>，再点<span>「添加」</span>。</p></li>
            </ol>
            ${fullscreen ? `<a class="lv-display-action" href="${escapeHtml(displayUrl(false))}">返回酒馆</a>` : ''}
        </div>`;
    }

    function changeViewport(active) {
        const method = active ? 'addEventListener' : 'removeEventListener';
        state.win[method]('resize', onResize);
        state.win.visualViewport?.[method]('resize', onResize);
        state.win.visualViewport?.[method]('scroll', onResize);
        if (state.win !== hostWin) state.win[method]('keydown', onWindowKeydown);
    }

    function moveTo(targetDoc, targetWin, display, collapsed) {
        watchOutside(false);
        changeViewport(false);
        runCleanups();
        closeSheet(false);
        cancelHold();
        closeCapsuleMenu();
        state.editingViewport = null;
        state.drag = null;
        state.capsuleDrag = null;
        state.doc = targetDoc;
        state.win = targetWin;
        if (display) state.root.dataset.display = display; else delete state.root.dataset.display;
        state.root.dataset.device = detectDevice();
        state.root.dataset.collapsed = collapsed ? 'yes' : 'no';
        state.doc.documentElement.appendChild(state.root);
        changeViewport(true);
        if (collapsed) privacy.close();
        render();
        onResize();
    }

    function attachWindow(pipWindow) {
        const target = pipWindow.document;
        target.title = '蓝图 Live';
        enableSafeArea(target);
        target.documentElement.lang = 'zh-CN';
        const base = target.createElement('base');
        base.href = hostDoc.baseURI;
        target.head.appendChild(base);
        loadStyles(target);
        const wasCollapsed = state.root.dataset.collapsed === 'yes';
        state.placeholder = hostDoc.createElement('div');
        state.placeholder.id = 'bp-live-root';
        state.placeholder.dataset.display = 'placeholder';
        state.placeholder.innerHTML = '<div class="lv-pip-placeholder"><button type="button" class="lv-display-action">已在独立小窗中</button><button type="button" class="lv-display-action">收回</button></div>';
        const [focus, recall] = state.placeholder.querySelectorAll('button');
        focus.addEventListener('click', () => void pip.open());
        recall.addEventListener('click', () => pip.close());
        if (wasCollapsed) privacy.lock();
        moveTo(target, pipWindow, 'pip', false);
        hostDoc.documentElement.appendChild(state.placeholder);
        if (wasCollapsed && !privacy.isLocked()) state.pack?.onOpen?.(appApi());
        if (!privacy.isLocked()) state.slots.statusEl?.querySelector('[data-act="collapse"]')?.focus({ preventScroll: true });
    }

    function detachWindow() {
        state.placeholder?.remove();
        state.placeholder = null;
        if (state.doc === hostDoc) return;
        hostWin.clearTimeout(state.toastTimer);
        if (state.slots.toastEl) {
            state.slots.toastEl.textContent = '';
            state.slots.toastEl.classList.remove('lv-show');
        }
        moveTo(hostDoc, hostWin, null, true);
    }

    function syncFullscreen() {
        const active = (api.capabilities?.floor === false || isFullscreenPhone(hostWin.location?.hash)) && api.isEnabled();
        if (active && !state.restoreViewport) {
            state.restoreViewport = enableSafeArea(hostDoc);
            state.root.dataset.display = 'fullscreen';
            state.root.dataset.collapsed = 'no';
        } else if (!active && state.restoreViewport) {
            state.restoreViewport();
            state.restoreViewport = null;
            delete state.root.dataset.display;
            state.root.dataset.collapsed = 'yes';
        }
        state.root.dataset.device = detectDevice();
    }

    // 同页点「全屏地址」或浏览器前进后退只改 #，不会重新加载，在原页切换。
    function onHashChange() {
        const wasFullscreen = state.root.dataset.display === 'fullscreen';
        if (wasFullscreen === (isFullscreenPhone(hostWin.location.hash) && api.isEnabled())) return;
        if (!wasFullscreen) pip.close();
        syncFullscreen();
        if (wasFullscreen) {
            state.root.dataset.collapsed = 'no';
            collapse(false); // 与手动收起一致：上锁、停止盯外部点击、摆好胶囊
        } else {
            watchOutside(false);
            onResize();
            render();
            void enterDesktop();
        }
    }

    // 仅加载壳和版式包声明的本地样式。使用绝对地址保留 CSS 内的相对资源路径。
    function loadStyles(target = hostDoc) {
        const hrefs = state.pack.styles?.flatMap(src => {
            if (!/^[A-Za-z0-9_./-]+\.css$/.test(src) || src.startsWith('/') || src.split('/').includes('..')) return [];
            return [new URL(src, state.pack.baseUrl ?? baseUrl).href];
        }) ?? [];
        if (baseUrl) hrefs.push(new URL('./src/ui/independent-display.css', baseUrl).href);
        if (api.capabilities?.floor === false && baseUrl) hrefs.push(new URL('./web/local.css', baseUrl).href);
        if (!hrefs.length) return;
        const hostLinks = [...hostDoc.querySelectorAll('link[rel=stylesheet]')];
        for (const href of hrefs) {
            const existing = hostLinks.find(link => link.href === href);
            if (target === hostDoc && existing) continue;
            if (target !== hostDoc && existing?.sheet) {
                let css = '';
                try { css = [...existing.sheet.cssRules].map(rule => rule.cssText).join('\n'); } catch { /* 只读不到规则时沿用链接 */ }
                // 已载入且没有相对资源的规则直接带过去，避免小窗闪现未排版页面。
                if (css && !/\b(?:url|image-set)\s*\(|@import\b/i.test(css)) {
                    const style = target.createElement('style');
                    style.textContent = css;
                    style.dataset.bpLive = state.pack.id;
                    target.head.appendChild(style);
                    if (style.sheet) continue;
                    style.remove(); // 宿主 CSP 若禁用内联样式，则沿用本地链接
                }
            }
            const link = target.createElement('link');
            link.rel = 'stylesheet';
            link.href = href;
            link.dataset.bpLive = state.pack.id;
            target.head.appendChild(link);
        }
    }

    return { pip, canPop, displaySettings, renderHomeScreenHelp, changeViewport, syncFullscreen, onHashChange, onResize, loadStyles };
}
