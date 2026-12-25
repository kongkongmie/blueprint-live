// 界面壳（内核）：挂载 #bp-live-root、选版式包、主题与 --lv-* token、路由、轻提示 / 底部弹层、
// 事件驱动的刷新、收起 / 展开 / 拖动。它不认识任何具体长相：长相全部来自版式包（renderShell / screens / parts）。
// DOM 只通过宿主或独立窗体访问，壳与版式样式都限定在 #bp-live-root 下。
import { currentLife, isApiDetour, lifeErrorText, needsStart } from '../apps/life-view.js';
import { baseTokens, colorUtils, resolveMode, resolveSeeds, validAppearance } from './theme.js';
import { pipScale, createPictureInPicture, enableSafeArea, isFullscreenPhone, phoneUrl, supportsPictureInPicture } from './independent-display.js';

export const SHELL_OPS = new Set(['go', 'back', 'close', 'mode', 'collapse', 'expand', 'lock', 'pop-window']);
const SAVE_NOTES = {
    failed: '存档暂时没写进酒馆，会自动重试，先别关页面', recovered: '存档已经写好了', restored: '已换回那份备份',
    clash: '别的设备刚改过存档，已合在一起。这边原来的那份在「存档与备份」里',
};
const HANDSET_GAP = 10;
const CAPSULE_GAP = 8;
const CAPSULE_DEFAULT_GAP = 20;
const DRAG_THRESHOLD = 5;
const REFRESH_EVENTS = ['brain:changed', 'brain:knowledge', 'profile-deck:changed', 'message:added', 'message:updated', 'message:typing', 'turn:debouncing', 'turn:status', 'agreement:changed', 'chronicle:changed',
    'contact:changed', 'meet:requesting', 'meet:started', 'meet:ended', 'meet:failed', 'enabled:changed', 'chat:switched', 'transport:progress', 'storage:error', 'storage:saved',
    'realtime:tick', 'world:changed', 'weather:changed', 'prompt:changed', 'summary:created', 'story-import:changed', 'floor:changed', 'lives:changed'];

const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function parsePath(path) {
    const [main = 'home', next, sub] = String(path || 'home').split('/');
    if (main === 'chat' && sub === 'meet') return { id: 'meet', contact: next ?? '' };
    return { id: main, contact: main === 'chat' || main === 'meet' ? (next ?? '') : '' };
}

export function createShell({ live, doc: hostDoc, win: hostWin, baseUrl = '', query = new URLSearchParams(), story = null }) {
    let doc = hostDoc;
    let win = hostWin;
    const api = live.api;
    const privacy = api.privacyLock;
    const registry = live.registry;
    let root = null;
    let pack = null;
    let slots = null;
    let route = { id: 'home', contact: '' };
    let previous = 'home';
    let prefs = validAppearance(null);
    let mode = 'day';
    let tokens = {};
    let hostSeeds = {};
    let modeOverride = ['day', 'night'].includes(query.get('mode')) ? query.get('mode') : null;
    let pageCleanups = [];
    let refreshHandler = null;
    let refreshTimer = null;
    let sheetTrigger = null;
    let toastTimer = null;
    let observer = null;
    let offEvents = [];
    let drag = null;
    let outsidePress = null;
    let watchingOutside = false;
    let outsideCollapsedAt = 0;
    let editingViewport = null;
    let capsuleDrag = null;
    let capsuleDock = null;
    let suppressCapsuleClick = false;
    let capsuleObserver = null;
    let readonlyOpen = false;
    let afterUnlock = 'home';
    let placeholder = null;
    let restoreViewport = null;
    let capsuleMenu = null;
    let holdTimer = null;
    let starting = false; // 桌面入口还没有人生：只给开局页
    let shownKey = 'floor';
    const displayUrl = fullscreen => phoneUrl(hostWin.location.href, fullscreen);
    const canPop = () => api.isEnabled() && !root?.dataset.display && root?.dataset.device === 'desktop' && supportsPictureInPicture(hostWin);
    const pip = createPictureInPicture({ win: hostWin, canOpen: canPop, attach: attachWindow, detach: detachWindow,
        onError: () => { expand(); toast('无法打开独立小窗，请再点一次试试'); } });

    const $ = sel => root?.querySelector(sel);
    const isMounted = () => !!root;
    const capsuleEl = () => slots?.capsuleEl ?? $('.lv-capsule');
    const visibleDesktopCapsule = () => root?.dataset.device === 'desktop' && root.dataset.collapsed === 'yes' ? capsuleEl() : null;

    // ———— 外观
    function readPrefs() {
        const appearance = api.getSettings().appearance;
        prefs = validAppearance(appearance.themePack?.appearance ?? null);
        const dock = appearance.capsuleDock;
        capsuleDock = ['left', 'right'].includes(dock?.side) && Number.isFinite(dock.yRatio) ? dock : null;
        const override = query.get('theme');
        if (['empty', 'tide'].includes(override)) Object.assign(prefs, { theme: 'blueprint', blueprint: override });
        if (['fern', 'plum'].includes(override)) prefs.theme = override;
    }
    function applyTheme() {
        if (!root) return;
        mode = resolveMode(prefs, hostDoc.documentElement.dataset.bpMode, modeOverride);
        const seeds = resolveSeeds(prefs, mode, hostSeeds);
        const base = baseTokens(seeds, mode);
        const next = { ...base, ...(pack?.deriveTokens?.(base, seeds, mode, colorUtils) ?? {}) };
        for (const target of [root, placeholder]) {
            if (!target) continue;
            for (const k of Object.keys(tokens)) if (!(k in next)) target.style.removeProperty(k);
            for (const [k, v] of Object.entries(next)) target.style.setProperty(k, v);
            for (const k of ['wall', 'bubble', 'font', 'text', 'icons']) target.dataset[k] = prefs[k];
            target.dataset.mode = mode;
        }
        tokens = next;
        pack?.applyAppearance?.(root, prefs, api.isEnabled(), api);
    }
    async function savePrefs(patch) {
        prefs = validAppearance({ ...prefs, ...patch });
        await api.updateSettings({ appearance: { themePack: { kind: 'blueprint-live-theme', version: 1, appearance: prefs } } });
        render();
    }
    // 主屏布局：每套版式包各存一份，长什么样由版式包的 layoutCodec 说了算。
    const installedApps = () => registry.listApps().filter(app => !app.hideFromHome && !app.disabled);
    const homeLayout = () => pack.layoutCodec.normalize(api.getSettings().appearance?.themePack?.packLayouts?.[pack.id] ?? null, installedApps());
    async function saveHomeLayout(layout) {
        const next = layout == null ? null : pack.layoutCodec.normalize(layout, installedApps());
        await api.updateSettings({ appearance: { themePack: { kind: 'blueprint-live-theme', version: 1, appearance: prefs, packLayouts: { [pack.id]: next } } } });
        render();
    }

    // ———— 提示 / 弹层
    function toast(text) {
        const el = slots?.toastEl;
        if (!el) return;
        el.textContent = privacy.isLocked() ? '蓝图 Live 有新提醒' : text;
        el.classList.add('lv-show');
        hostWin.clearTimeout(toastTimer);
        toastTimer = hostWin.setTimeout(() => { el.classList.remove('lv-show'); if (text === featLine) featLine = ''; showFeats(); }, 2600);
    }
    // 拿到成就只在底部说一行；别的提示先说完，锁着、收着、去见面时先攒着。
    let featLine = '';
    function showFeats() {
        if (!root || !slots?.toastEl || root.dataset.collapsed === 'yes' || privacy.isLocked() || route.id === 'meet' || route.path?.includes('/pages')) return;
        if (!featLine) {
            const { names = [], old } = api.feats?.takeNews() ?? {};
            if (!names.length) return;
            featLine = old ? `补发了 ${names.length} 枚成就，在主屏「成就」里` : `成就 · ${names.slice(0, 3).join('、')}${names.length > 3 ? `等 ${names.length} 枚` : ''}`;
        }
        if (!slots.toastEl.classList.contains('lv-show')) toast(featLine);
    }
    function phoneOpened() {
        if (!root || root.dataset.collapsed === 'yes' || privacy.isLocked()) return;
        api.feats?.opened();
        showFeats();
    }
    // 「进行中」细纸条：版式包通用；返回收尾函数，可多处并发（显示最新一条文字）。
    const busyTasks = [];
    function busy(text) {
        const task = { text: String(text || '处理中…') };
        busyTasks.push(task);
        paintBusy();
        return () => {
            const i = busyTasks.indexOf(task);
            if (i >= 0) busyTasks.splice(i, 1);
            paintBusy();
        };
    }
    function paintBusy() {
        const host = slots?.pageEl?.parentElement;
        if (!host) return;
        let bar = host.querySelector(':scope > .lv-busybar');
        if (!busyTasks.length) { bar?.remove(); return; }
        if (!bar) {
            bar = doc.createElement('div');
            bar.className = 'lv-busybar';
            bar.setAttribute('role', 'status');
            bar.innerHTML = '<i aria-hidden="true"></i><span></span>';
            slots.pageEl.before(bar);
        }
        bar.lastElementChild.textContent = busyTasks[busyTasks.length - 1].text;
    }
    function sheet(html, opts = {}) {
        if (!slots || privacy.isLocked()) return null;
        // 操作面板会占用底部，清掉上一操作留下的短提示，避免覆盖正文。
        slots.toastEl?.classList.remove('lv-show');
        if (!slots.overlayEl.childElementCount) sheetTrigger = doc.activeElement;
        slots.pageEl.inert = true;
        slots.overlayEl.innerHTML = `<div class="lv-scrim"><section tabindex="-1" class="lv-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(opts.ariaLabel || '操作面板')}"><i class="lv-handle"></i></section></div>`;
        const el = slots.overlayEl.querySelector('.lv-sheet');
        if (typeof html === 'function') html(el, closeSheet); else el.insertAdjacentHTML('beforeend', html);
        opts.wire?.(el, closeSheet);
        el.focus({ preventScroll: true });
        return el;
    }
    function closeSheet(restore = true) {
        if (!slots) return;
        slots.overlayEl.replaceChildren();
        slots.pageEl.inert = false;
        if (restore) sheetTrigger?.focus?.({ preventScroll: true });
        sheetTrigger = null;
    }
    const sheetOpen = () => !!slots?.overlayEl.childElementCount;

    // ———— 手机显示哪一份：楼层入口 = 同层；桌面图标 / 小窗 / 全屏 = 上次的人生
    const contextKey = () => {
        const context = api.context?.get?.();
        return context?.type === 'life' ? `life:${context.lifeId}` : context?.type === 'lives' ? 'lives' : 'floor';
    };
    function enterDesktop() {
        if (!api.lives || !root || contextKey() !== 'floor') return null;
        const empty = !api.lives.list().length;
        // 没做开局页的版式包直接进人生。
        if (needsStart(api) && pack.screens.start) {
            if (api.isEnabled()) { starting = true; if (route.id !== 'start' && !isApiDetour(route.path)) navigate('start'); }
            return null;
        }
        if (empty && !api.isEnabled()) return null; // 关着的时候不为了看一眼而建档
        starting = false;
        const done = busy('正在翻开…');
        return api.context.enterLife().catch(error => toast(lifeErrorText(error))).finally(done);
    }
    function onContextChange() {
        const key = contextKey();
        if (key === shownKey) return;
        shownKey = key;
        if (key !== 'floor') starting = false;
        previous = 'home';
        afterUnlock = 'home';
        closeSheet(false);
        navigate(key === 'lives' ? 'lives' : 'home', { initial: true });
    }
    const lifeUi = () => ({
        needsStart: () => starting,
        started: () => { starting = false; },
        restart: () => { starting = true; navigate('start'); },
        storyAvailable: () => !!story?.available(),
        goStory: () => story?.open(),
        goLife: () => enterDesktop(),
    });
    function download(fileName, text) {
        const url = win.URL.createObjectURL(new win.Blob([text], { type: 'application/json' }));
        const link = doc.createElement('a');
        link.href = url;
        link.download = fileName;
        link.hidden = true;
        root.appendChild(link);
        link.click();
        link.remove();
        win.setTimeout(() => win.URL.revokeObjectURL(url), 30_000);
    }
    // 聊天图片、动态配图、分享缩略图失联时不留裂图（头像、壁纸、表情各有自己的兜底）。
    function onImageError(e) {
        const img = e.target;
        if (img?.tagName !== 'IMG') return;
        if (img.matches('.lv-sharethumb')) return img.remove();
        if (!img.closest('.lv-shot, .lv-feed-photos')) return;
        const gone = doc.createElement('span');
        gone.className = 'lv-paper-photo lv-gone';
        gone.textContent = '图片打不开了';
        img.replaceWith(gone);
    }

    // ———— 路由 / 渲染
    function contactOr(id) {
        const list = api.getContacts();
        return list.some(c => c.id === id) ? id : ((list.find(c => c.kind !== 'group') ?? list[0])?.id ?? '');
    }
    function appApi(app) {
        return {
            data: api, isEnabled: api.isEnabled, on: (event, fn) => scopeOn(event, fn),
            theme: {
                tokens: { ...tokens }, mode, modePref: prefs.mode, packId: pack?.id, device: root?.dataset.device, prefs: { ...prefs },
                availablePacks: () => registry.listPacks().map(({ id, name }) => ({ id, name })),
                availablePalettes: () => pack?.capabilities?.palettes ?? [], updateAppearance: savePrefs,
            },
            ui: {
                navigate, back: () => navigate(previous || 'home'), toast, busy, sheet, closeSheet, parts: pack?.parts, esc: escapeHtml,
                isExpanded: () => !!root && root.dataset.collapsed !== 'yes',
                canShowSheet: () => !!root && root.dataset.collapsed !== 'yes' && !privacy.isLocked() && !sheetOpen(),
                onLeave: fn => { pageCleanups.push(fn); }, onRefresh: fn => { refreshHandler = fn; }, refresh: render,
                get route() { return route; }, apps: () => registry.listApps(), widgets: () => registry.listWidgets(), homeLayout: { get: homeLayout, save: saveHomeLayout },
                storyNow: api.getStoryNow, clockState: () => api.getClockState?.() ?? null,
                displaySettings, life: lifeUi(), download,
                brainPreview() {
                    const last = live.store.scoped('brain').getPhoneState()?.threads.brain?.hotMessages.findLast(m => !m.displayHidden);
                    return last && { kind: last.kind, text: last.text, createdAt: last.createdAt };
                },
            },
            app,
        };
    }
    function scopeOn(event, fn) {
        const sc = api.scope();
        pageCleanups.push(() => sc.dispose());
        return sc.on(event, fn);
    }

    function runCleanups() {
        const list = pageCleanups;
        pageCleanups = [];
        refreshHandler = null;
        for (const fn of list) { try { fn(); } catch (e) { live.kernel.logger.warn?.('[蓝图Live] 页面清理出错', e); } }
    }

    function navigate(path, { initial = false } = {}) {
        let next = parsePath(path);
        if (starting && next.id !== 'lock' && next.id !== 'start' && !isApiDetour(path)) { path = 'start'; next = parsePath(path); }
        if (next.id === 'lock' && !privacy.isLocked()) privacy.lock();
        if (privacy.isLocked()) {
            if (next.id !== 'lock') afterUnlock = path || 'home';
            if (!initial && route.id === 'lock' && root?.dataset.locked === 'yes') return;
            path = 'lock';
            next = parsePath(path);
        }
        if (api.context?.get().lifeId === 'brain' && next.id !== 'lock' && next.contact !== 'brain') {
            const back = api.brain.close();
            if (path === 'list') { path = back; next = parsePath(path); }
        }
        if (['chat', 'meet'].includes(next.id)) next.contact = contactOr(next.contact);
        if (!initial && route.id !== next.id) previous = route.id === 'add-to-home' ? 'settings' : route.id;
        route = { ...next, path };
        render();
    }

    function render() {
        if (!root || !pack) return;
        const locked = privacy.isLocked();
        if (locked && root.dataset.locked !== 'yes' && slots.toastEl) {
            hostWin.clearTimeout(toastTimer);
            slots.toastEl.textContent = '';
            slots.toastEl.classList.remove('lv-show');
        }
        if (locked) route = { ...parsePath('lock'), path: 'lock' };
        root.dataset.locked = locked ? 'yes' : 'no';
        runCleanups();
        closeSheet(false);
        applyTheme();
        const page = slots.pageEl;
        page.dataset.page = route.id;
        const app = registry.getApp(route.id);
        const painter = locked ? pack.screens.privacyLock : pack.screens[route.id] ?? (route.id === 'meet' ? pack.screens.chat : null);
        const el = page;
        const ctx = appApi(app);
        try {
            if (locked) {
                el.replaceChildren();
                painter?.(el, ctx, route);
            } else if (route.id === 'add-to-home' && api.isEnabled() && hostWin.location?.href) renderHomeScreenHelp(el);
            else if (painter) painter(el, ctx, route);
            else if (app && !app.comingSoon && typeof app.render === 'function') app.render(el, ctx, route);
            else el.innerHTML = pack.parts.empty({ iconName: 'book', title: `${app?.name ?? '这一页'}　敬请期待`, desc: '这个功能会在后面的版本里开放。', actionHTML: `<button type="button" class="lv-btn lv-paperbtn" data-act="go:home">回主屏</button>` });
        } catch (error) {
            live.kernel.logger.error?.('[蓝图Live] 页面渲染出错', error);
            if (!locked) el.innerHTML = pack.parts.empty({ iconName: 'book', title: '这一页出了点问题', desc: String(error?.message ?? error), actionHTML: `<button type="button" class="lv-btn lv-paperbtn" data-act="go:home">回主屏</button>` });
        }
        renderStatus();
        const status = slots.windowControlsEl ?? slots.statusEl;
        const popButton = status?.querySelector('.lv-pop-status');
        if (canPop() && status && !popButton) status.insertAdjacentHTML('beforeend', `<button type="button" class="lv-pop-status" data-act="pop-window" aria-label="弹出为独立小窗" title="弹出为独立小窗">${pack.parts.icon?.('share', 16) ?? '↗'}</button>`);
        else if (!canPop()) popButton?.remove();
        pack.renderCapsule?.(slots.capsuleEl, { unread: unreadTotal(), enabled: api.isEnabled() });
        if (route.id === 'meet') pack.screens.meetSheet?.(el, ctx, route);
        phoneOpened();
    }

    function renderStatus() {
        const locked = privacy.isLocked();
        pack.renderStatus?.(slots.statusEl, {
            life: locked ? null : currentLife(api),
            device: root.dataset.device, mode, storyNow: api.getStoryNow(), clockState: api.getClockState?.() ?? null,
            floor: locked || contextKey() !== 'floor' ? null : api.floor?.status?.() ?? null, canLock: privacy.status().hasPasscode && !locked,
            app: locked ? null : appApi(),
        });
    }

    const unreadTotal = () => api.getContacts().reduce((n, c) => n + api.getUnread(c.id), 0);

    function onPrivacyChange({ locked, reason }) {
        if (locked) {
            previous = 'home';
            afterUnlock = 'home';
            render();
        } else if (route.id === 'lock' && (reason === 'unlocked' || reason === 'credential')) {
            const target = afterUnlock;
            afterUnlock = 'home';
            navigate(target, { initial: true });
            if (route.id === 'home' && root.dataset.collapsed !== 'yes') pack?.onOpen?.(appApi());
        } else if (reason === 'preferences') scheduleRefresh('privacy-lock:changed');
    }

    function scheduleRefresh(event) {
        if (!root || refreshTimer !== null) return;
        refreshTimer = hostWin.setTimeout(() => {
            refreshTimer = null;
            if (!root) return;
            if (privacy.isLocked() && root.dataset.locked !== 'yes') render();
            else if (refreshHandler) { try { renderStatus(); refreshHandler(event); } catch (e) { live.kernel.logger.warn?.('[蓝图Live] 局部刷新出错', e); } }
            else if (!sheetOpen()) render();
            pack?.renderCapsule?.(slots.capsuleEl, { unread: unreadTotal(), enabled: api.isEnabled() });
        }, 0);
    }

    // ———— 布局（任何窗口默认保持桌面手机框外观；仅显式 ?device=mobile 时切全屏模式）
    function detectDevice() {
        if (root?.dataset.display === 'pip') return 'desktop';
        return root?.dataset.display === 'fullscreen' || query.get('device') === 'mobile' ? 'mobile' : 'desktop';
    }
    function fitHandset() {
        const frame = $('.lv-handset');
        if (!frame) return;
        if (root.dataset.display === 'pip') {
            delete root.dataset.keyboard;
            frame.style.setProperty('--lv-device-scale', pipScale(win.innerWidth, win.innerHeight));
            return;
        }
        const desktop = root.dataset.device === 'desktop';
        const viewport = win.visualViewport;
        const height = Math.min(win.innerHeight, viewport?.height ?? win.innerHeight);
        // 键盘可能只压缩可视视口，也可能连布局视口一起压缩。保持输入前的字号和宽度。
        const typing = editingViewport && editingViewport.width === win.innerWidth && height < editingViewport.height - 60;
        const normalHeight = typing ? editingViewport.height : win.innerHeight;
        const scale = desktop ? Math.max(0.3, Math.min(1, (normalHeight - 2 * HANDSET_GAP) / 810, (win.innerWidth - 2 * HANDSET_GAP) / 394)) : 1;
        if (typing) {
            root.dataset.keyboard = 'yes';
            const available = desktop ? Math.min(810, (height - 12) / scale) : height;
            root.style.setProperty('--lv-input-height', `${available}px`);
            root.style.setProperty('--lv-input-top', `${(viewport?.offsetTop ?? 0) + (height - available * scale) / 2}px`);
        } else {
            delete root.dataset.keyboard;
            root.style.removeProperty('--lv-input-height');
            root.style.removeProperty('--lv-input-top');
            if (editingViewport && !doc.activeElement?.matches?.('input, textarea, [contenteditable="true"]')) editingViewport = null;
        }
        if (!desktop) return;
        frame.style.setProperty('--lv-device-scale', scale);
        if (!typing && frame.style.left && root.dataset.collapsed !== 'yes') place(frame, parseFloat(frame.style.left), parseFloat(frame.style.top));
    }
    function onFocusIn(e) {
        if (!e.target.matches?.('input, textarea, [contenteditable="true"]')) return;
        if (root.dataset.keyboard !== 'yes') editingViewport = { width: win.innerWidth, height: win.innerHeight };
        fitHandset();
    }
    function onFocusOut(e) {
        // 点发送或收起时，先等键盘退场再恢复布局，避免按钮在按下和松手之间移走。
        if (!editingViewport || root.dataset.keyboard === 'yes' || e.relatedTarget?.matches?.('input, textarea, [contenteditable="true"]')) return;
        editingViewport = null;
        fitHandset();
    }
    function place(frame, x, y) {
        const b = frame.getBoundingClientRect();
        frame.style.left = `${Math.max(HANDSET_GAP, Math.min(win.innerWidth - b.width - HANDSET_GAP, x))}px`;
        frame.style.top = `${Math.max(HANDSET_GAP, Math.min(win.innerHeight - b.height - HANDSET_GAP, y))}px`;
        frame.style.right = 'auto';
        frame.style.transform = 'none';
    }

    function capsuleBounds(capsule) {
        const { width, height } = capsule.getBoundingClientRect();
        return {
            right: Math.max(CAPSULE_GAP, win.innerWidth - width - CAPSULE_GAP),
            bottom: Math.max(CAPSULE_GAP, win.innerHeight - height - CAPSULE_GAP),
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
        if (capsuleDrag?.moved) {
            const { left, top } = capsule.getBoundingClientRect();
            placeCapsule(capsule, left, top, bounds);
        } else if (capsuleDock) {
            const left = capsuleDock.side === 'left' ? CAPSULE_GAP : bounds.right;
            placeCapsule(capsule, left, capsuleDock.yRatio * win.innerHeight, bounds);
        } else {
            const inset = CAPSULE_DEFAULT_GAP - CAPSULE_GAP;
            placeCapsule(capsule, bounds.right - inset, bounds.bottom - inset, bounds);
        }
    }
    // 仅旁听宿主的指针事件。拖选后即使松手回到起点，也不再算点击。
    function isOutside(e) {
        return !drag && !sheetOpen() && !$('.lv-handset')?.contains(e.target) && !capsuleEl()?.contains(e.target);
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
            outsideCollapsedAt = Date.now();
        }
    }
    function watchOutside(active) {
        outsidePress = null;
        if (root.dataset.device !== 'desktop' || active === watchingOutside) return;
        watchingOutside = active;
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
            if (active) doc.addEventListener(type, onOutsidePointer, { capture: true, passive: true });
            else doc.removeEventListener(type, onOutsidePointer, { capture: true });
        }
    }
    function expand() {
        closeCapsuleMenu();
        const wasCollapsed = root.dataset.collapsed === 'yes';
        root.dataset.collapsed = 'no';
        if (wasCollapsed && privacy.status().hasPasscode) {
            privacy.lock();
            render();
        }
        watchOutside(true);
        fitHandset();
        if (wasCollapsed && !privacy.isLocked()) pack?.onOpen?.(appApi());
        phoneOpened();
    }
    function collapse(focusCapsule = true) {
        if (!root) return;
        if (pip.active) { pip.close(); return; }
        if (root.dataset.display === 'fullscreen') return;
        pip.close(); // 用户在浏览器完成弹窗前收起时，取消这次切换
        watchOutside(false);
        editingViewport = null;
        drag = null;
        root.dataset.collapsed = 'yes';
        privacy.close();
        fitCapsule();
        if (focusCapsule) capsuleEl()?.focus?.({ preventScroll: true });
    }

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
            case 'back': navigate(previous || 'home'); break;
            case 'close': closeSheet(); break;
            case 'mode': savePrefs({ mode: mode === 'night' ? 'day' : 'night' }); modeOverride = null; break;
            case 'collapse': collapse(); break;
            case 'expand':
                void enterDesktop();
                expand();
                if (!privacy.isLocked()) $('.lv-status [data-act="collapse"]')?.focus?.({ preventScroll: true });
                break;
            case 'lock': privacy.lock(); navigate('lock'); break;
            case 'pop-window': closeCapsuleMenu(); void enterDesktop(); void pip.open(); break;
            default:
        }
    }
    function onKeydown(e) {
        const box = $('.lv-sheet');
        if (e.key === 'Escape' && capsuleMenu) {
            e.preventDefault();
            closeCapsuleMenu(true);
            return;
        }
        if (e.key === 'Escape' && !e.isComposing && root.dataset.collapsed !== 'yes') {
            e.preventDefault();
            e.stopPropagation();
            if (box) closeSheet();
            else collapse();
        }
        if (e.key === 'Tab' && box) {
            const f = [...box.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]')];
            if (!f.length) { e.preventDefault(); return; }
            const active = doc.activeElement;
            if (e.shiftKey && [f[0], box].includes(active)) { e.preventDefault(); f.at(-1).focus(); }
            else if (!e.shiftKey && active === f.at(-1)) { e.preventDefault(); f[0].focus(); }
        }
    }
    function onWindowKeydown(e) {
        // 解锁或页面重绘移走焦点后，Esc 仍能在独立窗体里关闭弹层或收回。
        if (e.key === 'Escape' && !root.contains(e.target)) onKeydown(e);
    }
    function onPointerDown(e) {
        const capsule = visibleDesktopCapsule();
        if (capsule?.contains(e.target)) {
            if (e.button !== 0 || e.isPrimary === false || capsuleDrag) return;
            suppressCapsuleClick = false;
            const { left, top } = capsule.getBoundingClientRect();
            capsuleDrag = { capsule, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, left, top, moved: false };
            capsule.setPointerCapture?.(e.pointerId);
            if (canPop()) holdTimer = hostWin.setTimeout(() => {
                holdTimer = null;
                suppressCapsuleClick = true;
                openCapsuleMenu();
            }, 550);
            return;
        }
        const handle = e.target.closest?.('.lv-status');
        const device = $('.lv-handset');
        if (handle && device && !root.dataset.display && root.dataset.device === 'desktop' && root.dataset.keyboard !== 'yes' && !e.target.closest('button')) {
            const r = device.getBoundingClientRect();
            drag = { x: e.clientX - r.left, y: e.clientY - r.top, device };
            handle.setPointerCapture?.(e.pointerId);
        }
    }
    function onPointerMove(e) {
        if (drag) place(drag.device, e.clientX - drag.x, e.clientY - drag.y);
        if (!capsuleDrag || capsuleDrag.pointerId !== e.pointerId || capsuleDrag.capsule !== visibleDesktopCapsule()) return;
        const { capsule, startX, startY, left, top, moved } = capsuleDrag;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) <= DRAG_THRESHOLD) return;
        cancelHold();
        if (capsuleMenu) return;
        capsuleDrag.moved = true;
        capsule.dataset.dragging = 'yes';
        placeCapsule(capsule, left + dx, top + dy);
    }
    function endCapsuleDrag(e, released) {
        if (!capsuleDrag || capsuleDrag.pointerId !== e.pointerId) return;
        cancelHold();
        const { capsule, moved } = capsuleDrag;
        capsuleDrag = null;
        if (!moved) return;
        if (released) {
            const { left, top } = capsule.getBoundingClientRect();
            const { right } = capsuleBounds(capsule);
            capsuleDock = {
                side: left - CAPSULE_GAP < right - left ? 'left' : 'right',
                yRatio: top / win.innerHeight,
            };
            suppressCapsuleClick = true;
            api.updateSettings({ appearance: { capsuleDock } }).catch(error => {
                live.kernel.logger.warn?.('[蓝图Live] 小手机图标停靠位置保存失败', error);
            });
        }
        fitCapsule();
        delete capsule.dataset.dragging;
    }
    function onPointerUp(e) {
        drag = null;
        onPointerMove(e);
        endCapsuleDrag(e, capsuleDrag?.capsule === visibleDesktopCapsule());
    }
    function onPointerCancel(e) {
        drag = null;
        endCapsuleDrag(e, false);
    }
    function onCapsuleClick(e) {
        // 键盘激活的 click.detail 为 0。下次按下也会清掉浏览器未派发的尾随点击。
        if (!suppressCapsuleClick || e.detail === 0 || !capsuleEl()?.contains(e.target)) return;
        suppressCapsuleClick = false;
        e.preventDefault();
        e.stopImmediatePropagation();
    }
    function cancelHold() {
        hostWin.clearTimeout(holdTimer);
        holdTimer = null;
    }
    function closeCapsuleMenu(restore = false) {
        if (!capsuleMenu) return;
        hostDoc.removeEventListener('pointerdown', dismissCapsuleMenu, { capture: true });
        capsuleMenu.remove();
        capsuleMenu = null;
        if (restore) capsuleEl()?.focus?.({ preventScroll: true });
    }
    function dismissCapsuleMenu(e) {
        if (!capsuleMenu?.contains(e.target) && !capsuleEl()?.contains(e.target)) closeCapsuleMenu();
    }
    function openCapsuleMenu() {
        const capsule = visibleDesktopCapsule();
        if (!capsule || !canPop()) return;
        cancelHold();
        closeCapsuleMenu();
        const { left, top, bottom } = capsule.getBoundingClientRect();
        capsuleMenu = hostDoc.createElement('div');
        capsuleMenu.className = 'lv-capsule-menu';
        capsuleMenu.innerHTML = '<button type="button" data-act="pop-window">弹出为独立小窗</button>';
        capsuleMenu.style.left = `${Math.max(8, Math.min(left, hostWin.innerWidth - 196))}px`;
        capsuleMenu.style.top = `${top > 66 ? top - 54 : bottom + 8}px`;
        root.appendChild(capsuleMenu);
        hostDoc.addEventListener('pointerdown', dismissCapsuleMenu, { capture: true, passive: true });
        capsuleMenu.querySelector('button').focus({ preventScroll: true });
    }
    function onCapsuleContext(e) {
        if (!canPop() || !visibleDesktopCapsule()?.contains(e.target)) return;
        e.preventDefault();
        openCapsuleMenu();
    }
    const onResize = () => { if (!root) return; fitHandset(); fitCapsule(); };
    const onActivity = event => {
        const wasLocked = root.dataset.locked === 'yes';
        privacy.activity();
        if (!wasLocked && privacy.isLocked()) {
            render();
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    };

    // ———— 独立显示
    function displaySettings() {
        if (api.capabilities?.floor === false) return '';
        if (!api.isEnabled() || !hostWin.location?.href) return '';
        return '<section class="lv-display-settings"><h3>独立显示</h3><div class="lv-display-actions">'
            + (canPop() ? '<button type="button" class="lv-display-action" data-act="pop-window">弹出为独立小窗</button>' : '')
            + '<button type="button" class="lv-display-action" data-act="go:add-to-home">添加到主屏幕</button></div></section>';
    }

    function renderHomeScreenHelp(el) {
        const fullscreen = root.dataset.display === 'fullscreen';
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
        win[method]('resize', onResize);
        win.visualViewport?.[method]('resize', onResize);
        win.visualViewport?.[method]('scroll', onResize);
        if (win !== hostWin) win[method]('keydown', onWindowKeydown);
    }

    function moveTo(targetDoc, targetWin, display, collapsed) {
        watchOutside(false);
        changeViewport(false);
        runCleanups();
        closeSheet(false);
        cancelHold();
        closeCapsuleMenu();
        editingViewport = null;
        drag = null;
        capsuleDrag = null;
        doc = targetDoc;
        win = targetWin;
        if (display) root.dataset.display = display; else delete root.dataset.display;
        root.dataset.device = detectDevice();
        root.dataset.collapsed = collapsed ? 'yes' : 'no';
        doc.documentElement.appendChild(root);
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
        const wasCollapsed = root.dataset.collapsed === 'yes';
        placeholder = hostDoc.createElement('div');
        placeholder.id = 'bp-live-root';
        placeholder.dataset.display = 'placeholder';
        placeholder.innerHTML = '<div class="lv-pip-placeholder"><button type="button" class="lv-display-action">已在独立小窗中</button><button type="button" class="lv-display-action">收回</button></div>';
        const [focus, recall] = placeholder.querySelectorAll('button');
        focus.addEventListener('click', () => void pip.open());
        recall.addEventListener('click', () => pip.close());
        if (wasCollapsed) privacy.lock();
        moveTo(target, pipWindow, 'pip', false);
        hostDoc.documentElement.appendChild(placeholder);
        if (wasCollapsed && !privacy.isLocked()) pack?.onOpen?.(appApi());
        if (!privacy.isLocked()) slots.statusEl?.querySelector('[data-act="collapse"]')?.focus({ preventScroll: true });
    }

    function detachWindow() {
        placeholder?.remove();
        placeholder = null;
        if (doc === hostDoc) return;
        hostWin.clearTimeout(toastTimer);
        if (slots.toastEl) {
            slots.toastEl.textContent = '';
            slots.toastEl.classList.remove('lv-show');
        }
        moveTo(hostDoc, hostWin, null, true);
    }

    function syncFullscreen() {
        const active = (api.capabilities?.floor === false || isFullscreenPhone(hostWin.location?.hash)) && api.isEnabled();
        if (active && !restoreViewport) {
            restoreViewport = enableSafeArea(hostDoc);
            root.dataset.display = 'fullscreen';
            root.dataset.collapsed = 'no';
        } else if (!active && restoreViewport) {
            restoreViewport();
            restoreViewport = null;
            delete root.dataset.display;
            root.dataset.collapsed = 'yes';
        }
        root.dataset.device = detectDevice();
    }

    // 同页点「全屏地址」或浏览器前进后退只改 #，不会重新加载，在原页切换。
    function onHashChange() {
        const wasFullscreen = root.dataset.display === 'fullscreen';
        if (wasFullscreen === (isFullscreenPhone(hostWin.location.hash) && api.isEnabled())) return;
        if (!wasFullscreen) pip.close();
        syncFullscreen();
        if (wasFullscreen) {
            root.dataset.collapsed = 'no';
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
        const hrefs = pack.styles?.flatMap(src => {
            if (!/^[A-Za-z0-9_./-]+\.css$/.test(src) || src.startsWith('/') || src.split('/').includes('..')) return [];
            return [new URL(src, pack.baseUrl ?? baseUrl).href];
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
                    style.dataset.bpLive = pack.id;
                    target.head.appendChild(style);
                    if (style.sheet) continue;
                    style.remove(); // 宿主 CSP 若禁用内联样式，则沿用本地链接
                }
            }
            const link = target.createElement('link');
            link.rel = 'stylesheet';
            link.href = href;
            link.dataset.bpLive = pack.id;
            target.head.appendChild(link);
        }
    }

    // ———— 生命周期
    function mount({ expanded = true, readonly = false } = {}) {
        if (root) return root;
        const settings = api.getSettings();
        pack = registry.getPack(query.get('pack') || settings.appearance.activePackId) ?? registry.listPacks()[0] ?? null;
        if (!pack) throw new Error('没有已注册的版式包');
        readPrefs();
        readonlyOpen = readonly;
        privacy.lock();
        afterUnlock = 'home';
        root = doc.createElement('main');
        root.id = 'bp-live-root';
        root.dataset.pack = pack.id;
        root.dataset.collapsed = expanded ? 'no' : 'yes';
        syncFullscreen();
        // 挂在 html 而不是 body：酒馆窄屏给 body 加了 position:fixed，body 会自成一层，蓝图主脑面板（挂 html）就会整个盖住手机。
        doc.documentElement.appendChild(root);
        loadStyles();
        slots = pack.renderShell(root, { device: root.dataset.device, mode, unread: unreadTotal() });
        if (root.dataset.collapsed !== 'yes') watchOutside(true);
        fitHandset();
        fitCapsule();
        if (root.dataset.device === 'desktop' && capsuleEl() && win.ResizeObserver) {
            // 样式表异步加载或版式内容改变尺寸后，按实际图标尺寸重新计算。
            capsuleObserver = new win.ResizeObserver(fitCapsule);
            capsuleObserver.observe(capsuleEl());
        }
        root.addEventListener('click', onCapsuleClick, true);
        root.addEventListener('click', onClick);
        root.addEventListener('error', onImageError, true);
        root.addEventListener('keydown', onKeydown);
        root.addEventListener('contextmenu', onCapsuleContext);
        for (const type of ['pointerdown', 'click', 'keydown', 'input', 'wheel']) root.addEventListener(type, onActivity, true);
        root.addEventListener('focusin', onFocusIn);
        root.addEventListener('focusout', onFocusOut);
        root.addEventListener('pointerdown', onPointerDown);
        root.addEventListener('pointermove', onPointerMove);
        root.addEventListener('pointerup', onPointerUp);
        root.addEventListener('pointercancel', onPointerCancel);
        root.addEventListener('lostpointercapture', onPointerCancel);
        changeViewport(true);
        hostWin.addEventListener('hashchange', onHashChange);
        observer = new win.MutationObserver(() => { if (!modeOverride && prefs.mode === 'follow') render(); });
        observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-bp-mode'] });
        const sc = api.scope();
        offEvents = [() => sc.dispose()];
        const progress = new Map();
        sc.on('memory:busy', ({ id, kind }) => {
            const labels = { rebuild: '正在重建本档索引…', remove: '正在移除记忆索引…', clean: '正在整理初识印象…', summary: '正在整理小结与记忆…', recall: '正在翻找小本本…' };
            if (kind) progress.set(id, busy(labels[kind]));
            else { progress.get(id)?.(); progress.delete(id); }
        });
        offEvents.push(() => { for (const finish of progress.values()) finish(); });
        sc.on('privacy-lock:changed', onPrivacyChange);
        sc.on('save:notice', ({ type }) => { if (SAVE_NOTES[type]) toast(SAVE_NOTES[type]); });
        shownKey = contextKey();
        sc.on('context:changed', onContextChange);
        sc.on('chat:switched', () => {
            // 人生里的页面跟酒馆当前聊天无关。
            if (contextKey() !== 'floor') return;
            previous = 'home';
            afterUnlock = 'home';
            if (route.id === 'chat' || route.id === 'meet') navigate('home', { initial: true });
        });
        sc.on('enabled:changed', ({ enabled }) => {
            if (!root) return; // 同一次开关里前一个监听者可能已经卸下手机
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
        sc.on('theme:changed', ({ seeds } = {}) => { if (seeds) hostSeeds = seeds; render(); });
        navigate(query.get('screen') || 'home', { initial: true });
        if (root.dataset.display === 'fullscreen') {
            void enterDesktop();
            if (query.get('screen')) navigate(query.get('screen'), { initial: true });
        }
        if (root.dataset.collapsed !== 'yes' && !privacy.isLocked()) pack?.onOpen?.(appApi());
        return root;
    }
    function unmount() {
        if (!root) return;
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
        restoreViewport?.();
        restoreViewport = null;
        hostWin.clearTimeout(toastTimer);
        hostWin.clearTimeout(refreshTimer);
        refreshTimer = null;
        starting = false;
        pack?.unmountShell?.(root);
        root.remove();
        root = null; slots = null; tokens = {}; editingViewport = null;
        drag = null; capsuleDrag = null; suppressCapsuleClick = false;
    }

    return {
        mount, unmount, isMounted, navigate, render, toast, sheet, closeSheet, setAppearance: savePrefs, setHostSeeds(seeds) { hostSeeds = seeds ?? {}; if (root) render(); },
        open(opts) {
            if (pip.active) { void pip.open(); return root; }
            const newlyExpanded = !root || root.dataset.collapsed === 'yes';
            mount(opts);
            expand();
            if (newlyExpanded && !privacy.isLocked()) $('.lv-status [data-act="collapse"]')?.focus?.({ preventScroll: true });
            return root;
        },
        collapse,
        /** 桌面类入口（扩展面板、预设工具箱、?open=1）。 */
        openDesktop() {
            if (pip.active) { void pip.open(); return root; }
            mount({ expanded: false });
            void enterDesktop();
            return this.open({ expanded: true });
        },
        /** 开 / 收切换。点面板按钮收手机时，「点外面收起」已先一步收好，这一下不能又把它打开。 */
        toggleDesktop() {
            if (Date.now() - outsideCollapsedAt < 400) return root;
            if (!root || root.dataset.collapsed === 'yes') return this.openDesktop();
            collapse();
            return root;
        },
        /** 提示词后台：不用先翻开手机。带密码的手机要先解锁（后台里能看到聊天内容）。 */
        openPrompts() {
            if (pip.active) { void pip.open(); return false; }
            const mounted = isMounted();
            mount({ expanded: false });
            if (privacy.isLocked()) { this.open(); toast('先解锁，再打开提示词后台'); return false; }
            const app = appApi();
            pack.openPrompts?.(root, { ...app, ui: { ...app.ui, onLeave() {}, onRefresh() {},
                navigate: path => { expand(); navigate(path); } } }, { onClose() { if (!mounted && !api.isEnabled()) unmount(); else render(); } });
            return true;
        },
        /** 楼内入口在打开前调用：开局页只属于桌面入口。 */
        enterStory() { starting = false; },
        get root() { return root; }, get route() { return route; }, get mode() { return mode; }, get readonlyOpen() { return readonlyOpen; },
    };
}
