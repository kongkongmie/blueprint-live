// 界面壳（内核）：挂载 #bp-live-root、选版式包、主题与 --lv-* token、路由、轻提示 / 底部弹层、
// 事件驱动的刷新、收起 / 展开 / 拖动。它不认识任何具体长相：长相全部来自版式包（renderShell / screens / parts）。
// DOM 只通过宿主或独立窗体访问，壳与版式样式都限定在 #bp-live-root 下。
import { validAppearance } from './theme.js';
import { createAppearance } from './shell/appearance.js';
import { createOverlay } from './shell/overlay.js';
import { createNotices } from './shell/notices.js';
import { createRouting } from './shell/routing.js';
import { createHandset } from './shell/handset.js';
import { createCapsule } from './shell/capsule.js';
import { createInputEvents } from './shell/input-events.js';
import { createLockEvents } from './shell/lock-events.js';
import { createDisplay } from './shell/display.js';
import { createChime } from './chime/index.js';
import { createOutsideLinks } from './outside-link.js';

export { SHELL_OPS } from './shell/input-events.js';
export { parsePath } from './shell/routing.js';

const SAVE_NOTES = {
    failed: '存档暂时没写进酒馆，会自动重试，先别关页面', held: '还有内容没存上，重新开启 Live 后会接着存，先别清浏览器数据', recovered: '存档已经写好了', restored: '已换回那份备份',
    frozen: '账号或存档换过了，这一页不再保存，请刷新。',
    clash: '别的设备刚改过存档，已合在一起。这边原来的那份在「存档与备份」里',
};
const REFRESH_EVENTS = ['lifeMeet:entered', 'lifeMeet:left', 'brain:changed', 'brain:knowledge', 'profile-deck:changed', 'message:added', 'message:updated', 'message:typing', 'turn:debouncing', 'turn:status', 'agreement:changed', 'chronicle:changed',
    'contact:changed', 'meet:requesting', 'meet:started', 'meet:ended', 'meet:failed', 'enabled:changed', 'chat:switched', 'transport:progress', 'storage:error', 'storage:saved',
    'realtime:tick', 'world:changed', 'weather:changed', 'prompt:changed', 'summary:created', 'story-import:changed', 'floor:changed', 'lives:changed'];

export function createShell({ live, doc: hostDoc, win: hostWin, baseUrl = '', query = new URLSearchParams(), story = null }) {
    const api = live.api;
    const privacy = api.privacyLock;
    const registry = live.registry;
    const state = {
        doc: hostDoc, win: hostWin, root: null, pack: null, slots: null,
        route: { id: 'home', contact: '' }, previous: 'home', afterUnlock: 'home', starting: false,
        prefs: validAppearance(null), mode: 'day', tokens: {}, hostSeeds: {},
        modeOverride: ['day', 'night'].includes(query.get('mode')) ? query.get('mode') : null,
        refreshTimer: null, toastTimer: null, editingViewport: null, readonlyOpen: false,
        drag: null, capsuleDrag: null, capsuleDock: null, suppressCapsuleClick: false,
        capsuleMenu: null, outsideCollapsedAt: 0, placeholder: null, restoreViewport: null,
    };
    const $ = sel => state.root?.querySelector(sel);
    const isMounted = () => !!state.root;
    const chime = createChime({ api, store: live.store, win: hostWin,
        route: () => ({ open: !!state.root && state.root.dataset.collapsed !== 'yes' && state.route.id === 'chat', contact: state.route.contact }) });
    const ctx = { $, chime, api, privacy, registry, live, hostDoc, hostWin, baseUrl, query, story, state };
    const getDisplay = () => display;
    const appearance = createAppearance(ctx, () => routing.render());
    const overlay = createOverlay(ctx);
    const notices = createNotices(ctx);
    const outside = createOutsideLinks(ctx);
    const routing = createRouting(ctx, { appearance, overlay, notices, getDisplay });
    const handset = createHandset(ctx);
    const capsule = createCapsule(ctx, { handset, overlay, notices, getRouting: () => routing, getDisplay });
    const input = createInputEvents(ctx, { routing, capsule, overlay, appearance, getDisplay });
    const display = createDisplay(ctx, { routing, capsule, handset, overlay, notices, input });
    const { onPrivacyChange, onActivity } = createLockEvents(ctx, routing);

    const { readPrefs, savePrefs } = appearance;
    const { sheet, closeSheet } = overlay;
    const { toast, busy, showFeats } = notices;
    const { contextKey, enterDesktop, onContextChange, onImageError, appApi, runCleanups,
        navigate, render, unreadTotal, scheduleRefresh, syncContext } = routing;
    const { fitHandset, onFocusIn, onFocusOut } = handset;
    const { capsuleEl, fitCapsule, watchOutside, expand, collapse, onPointerDown, onPointerMove,
        onPointerUp, onPointerCancel, onCapsuleClick, onCapsuleContext, cancelHold, closeCapsuleMenu } = capsule;
    const { onClick, onKeydown } = input;
    const { pip, changeViewport, syncFullscreen, onHashChange, onResize, loadStyles } = display;
    let observer = null;
    let offEvents = [];
    let capsuleObserver = null;

    function showFrozen({ message } = {}) {
        if (!state.root) return;
        pip.close();
        const card = state.doc.createElement('div'), text = state.doc.createElement('p'), reload = state.doc.createElement('button');
        card.className = 'lv-session-frozen';
        card.setAttribute('role', 'alert');
        text.textContent = message ?? '账号或存档已切换，请刷新页面';
        reload.type = 'button';
        reload.textContent = '刷新页面';
        reload.addEventListener('click', () => hostWin.location.reload());
        card.append(text, reload);
        watchOutside(false);
        state.root.replaceChildren(card);
        state.root.dataset.frozen = 'yes';
        state.root.dataset.collapsed = 'no';
    }

    function mount({ expanded = true, readonly = false } = {}) {
        if (state.root) return state.root;
        const settings = api.getSettings();
        state.pack = registry.getPack(query.get('pack') || settings.appearance.activePackId) ?? registry.listPacks()[0] ?? null;
        if (!state.pack) throw new Error('没有已注册的版式包');
        readPrefs();
        state.readonlyOpen = readonly;
        privacy.lock();
        state.afterUnlock = 'home';
        state.root = state.doc.createElement('main');
        state.root.id = 'bp-live-root';
        state.root.dataset.pack = state.pack.id;
        state.root.dataset.collapsed = expanded ? 'no' : 'yes';
        syncFullscreen();
        // 挂在 html 而不是 body：酒馆窄屏给 body 加了 position:fixed，body 会自成一层，蓝图主脑面板（挂 html）就会整个盖住手机。
        state.doc.documentElement.appendChild(state.root);
        loadStyles();
        if (live.kernel.isFrozen()) { showFrozen(); return state.root; }
        state.slots = state.pack.renderShell(state.root, { device: state.root.dataset.device, mode: state.mode, unread: unreadTotal() });
        if (state.root.dataset.collapsed !== 'yes') watchOutside(true);
        fitHandset();
        fitCapsule();
        if (state.root.dataset.device === 'desktop' && capsuleEl() && state.win.ResizeObserver) {
            // 样式表异步加载或版式内容改变尺寸后，按实际图标尺寸重新计算。
            capsuleObserver = new state.win.ResizeObserver(fitCapsule);
            capsuleObserver.observe(capsuleEl());
        }
        state.root.addEventListener('click', onCapsuleClick, true);
        state.root.addEventListener('click', onClick);
        state.root.addEventListener('click', outside.onClick);
        state.root.addEventListener('error', onImageError, true);
        state.root.addEventListener('keydown', onKeydown);
        state.root.addEventListener('contextmenu', onCapsuleContext);
        for (const type of ['pointerdown', 'click', 'keydown', 'input', 'wheel']) state.root.addEventListener(type, onActivity, true);
        state.root.addEventListener('focusin', onFocusIn);
        state.root.addEventListener('focusout', onFocusOut);
        state.root.addEventListener('pointerdown', onPointerDown);
        state.root.addEventListener('pointermove', onPointerMove);
        state.root.addEventListener('pointerup', onPointerUp);
        state.root.addEventListener('pointercancel', onPointerCancel);
        state.root.addEventListener('lostpointercapture', onPointerCancel);
        changeViewport(true);
        hostWin.addEventListener('hashchange', onHashChange);
        observer = new state.win.MutationObserver(() => { if (!state.modeOverride && state.prefs.mode === 'follow') render(); });
        observer.observe(state.doc.documentElement, { attributes: true, attributeFilter: ['data-bp-mode'] });
        const sc = api.scope();
        offEvents = [() => sc.dispose()];
        if (live.floorVisits) offEvents.push(live.floorVisits.attach({
            open: () => !!state.root && !state.readonlyOpen && !privacy.isLocked() && state.root.dataset.collapsed !== 'yes',
            show: visit => state.pack.showVisitArrival?.(appApi(), visit),
            close: () => collapse(false),
        }));
        if (live.lifeVisits) {
            offEvents.push(live.lifeVisits.attach({
                open: () => !!state.root && !state.readonlyOpen && !privacy.isLocked() && state.root.dataset.collapsed !== 'yes',
                home: () => state.route.id === 'home',
                show: (visit, signal) => state.pack.showVisitArrival?.(appApi(), visit, signal),
                close: visit => navigate('chat/' + visit.contactId + '/pages'),
            }));
            const visits = new state.win.MutationObserver(() => live.lifeVisits.wake());
            visits.observe(state.root, { attributes: true, attributeFilter: ['data-collapsed'] });
            offEvents.push(() => visits.disconnect());
        }
        chime.start();
        const progress = new Map();
        sc.on('memory:busy', ({ id, kind }) => {
            const labels = { rebuild: '正在重建本档索引…', remove: '正在移除记忆索引…', clean: '正在整理初识印象…', summary: '正在整理小结与记忆…', recall: '正在翻找小本本…' };
            if (kind) progress.set(id, busy(labels[kind]));
            else { progress.get(id)?.(); progress.delete(id); }
        });
        offEvents.push(() => { for (const finish of progress.values()) finish(); });
        sc.on('session:frozen', showFrozen);
        sc.on('privacy-lock:changed', payload => { onPrivacyChange(payload); live.floorVisits?.wake(); });
        sc.on('save:notice', ({ type }) => {
            if (SAVE_NOTES[type]) toast(SAVE_NOTES[type]);
            if (type === 'frozen') scheduleRefresh('save:notice');
        });
        sc.on('image:missed', () => toast('TA 没看到这张图，只收到了文字。去「设置 → 接模型」看看现在用的线路'));
        // 在副 API 中心换了线路，开着的页面跟着更新。
        const onLine = () => scheduleRefresh('transport:line');
        hostWin.addEventListener('blueprint-subapi-state', onLine);
        offEvents.push(() => hostWin.removeEventListener('blueprint-subapi-state', onLine));
        syncContext();
        sc.on('context:changed', onContextChange);
        sc.on('chat:switched', () => {
            // 人生里的页面跟酒馆当前聊天无关。
            if (contextKey() !== 'floor') return;
            state.previous = 'home';
            state.afterUnlock = 'home';
            if (state.route.id === 'chat' || state.route.id === 'meet') navigate('home', { initial: true });
        });
        sc.on('enabled:changed', ({ enabled }) => {
            if (!state.root) return; // 同一次开关里前一个监听者可能已经卸下手机
            if (!enabled) {
                pip.close();
                cancelHold();
                closeCapsuleMenu();
            }
            syncFullscreen();
            onResize();
            render();
        });
        sc.on('feats:news', showFeats);
        for (const name of REFRESH_EVENTS) sc.on(name, () => scheduleRefresh(name));
        sc.on('story-import:changed', p => { const n = p?.notices ?? []; if (n.length) toast(n.length > 1 ? `${n[0].text}（另有 ${n.length - 1} 批）` : n[0].text); });
        sc.on('theme:changed', ({ seeds } = {}) => { if (seeds) state.hostSeeds = seeds; render(); });
        navigate(query.get('screen') || 'home', { initial: true });
        if (state.root.dataset.display === 'fullscreen') {
            void enterDesktop();
            if (query.get('screen')) navigate(query.get('screen'), { initial: true });
        }
        if (state.root.dataset.collapsed !== 'yes' && !privacy.isLocked()) state.pack?.onOpen?.(appApi());
        return state.root;
    }
    function unmount() {
        if (!state.root) return;
        closeSheet(false);
        outside.dismiss();
        chime.stop();
        pip.close();
        cancelHold();
        closeCapsuleMenu();
        watchOutside(false);
        runCleanups();
        for (const off of offEvents.splice(0)) off();
        privacy.lock();
        observer?.disconnect();
        capsuleObserver?.disconnect();
        capsuleObserver = null;
        changeViewport(false);
        hostWin.removeEventListener('hashchange', onHashChange);
        state.restoreViewport?.();
        state.restoreViewport = null;
        hostWin.clearTimeout(state.toastTimer);
        hostWin.clearTimeout(state.refreshTimer);
        state.refreshTimer = null;
        state.starting = false;
        state.pack?.unmountShell?.(state.root);
        state.root.remove();
        state.root = null; state.slots = null; state.tokens = {}; state.editingViewport = null;
        state.drag = null; state.capsuleDrag = null; state.suppressCapsuleClick = false;
    }

    return {
        mount, unmount, isMounted, navigate, render, toast, sheet, closeSheet, setAppearance: savePrefs, setHostSeeds(seeds) { state.hostSeeds = seeds ?? {}; if (state.root) render(); },
        open(opts) {
            if (pip.active) { void pip.open(); return state.root; }
            const newlyExpanded = !state.root || state.root.dataset.collapsed === 'yes';
            mount(opts);
            expand();
            if (newlyExpanded && !privacy.isLocked()) $('.lv-status [data-act="collapse"]')?.focus?.({ preventScroll: true });
            return state.root;
        },
        collapse,
        /** 桌面类入口（扩展面板、预设工具箱、?open=1）。 */
        openDesktop() {
            if (pip.active) { void pip.open(); return state.root; }
            mount({ expanded: false });
            void enterDesktop();
            return this.open({ expanded: true });
        },
        /** 开 / 收切换。点面板按钮收手机时，「点外面收起」已先一步收好，这一下不能又把它打开。 */
        toggleDesktop() {
            if (Date.now() - state.outsideCollapsedAt < 400) return state.root;
            if (!state.root || state.root.dataset.collapsed === 'yes') return this.openDesktop();
            collapse();
            return state.root;
        },
        /** 提示词后台：不用先翻开手机。带密码的手机要先解锁（后台里能看到聊天内容）。 */
        openPrompts() {
            if (api.getSettings().developerMode !== true) return false;
            if (pip.active) { void pip.open(); return false; }
            const mounted = isMounted();
            mount({ expanded: false });
            if (privacy.isLocked()) { this.open(); toast('先解锁，再打开提示词后台'); return false; }
            const app = appApi();
            state.pack.openPrompts?.(state.root, { ...app, ui: { ...app.ui, onLeave() {}, onRefresh() {},
                navigate: path => { expand(); navigate(path); } } }, { onClose() { if (!mounted && !api.isEnabled()) unmount(); else render(); } });
            return true;
        },
        /** 楼内入口在打开前调用：开局页只属于桌面入口。 */
        enterStory() { state.starting = false; },
        get root() { return state.root; }, get route() { return state.route; }, get mode() { return state.mode; }, get readonlyOpen() { return state.readonlyOpen; },
    };
}
