import { namedApp } from '../../apps/feed-view.js';
import { currentLife, isApiDetour, lifeErrorText, needsStart } from '../../apps/life-view.js';
import { escapeHtml } from './overlay.js';
import { createPlaces } from './places.js';

export function parsePath(path) {
    const [main = 'home', next, sub] = String(path || 'home').split('/');
    if (main === 'chat' && sub === 'meet') return { id: 'meet', contact: next ?? '' };
    return { id: main, contact: main === 'chat' || main === 'meet' ? (next ?? '') : '' };
}

export function createRouting({ api, privacy, registry, live, hostWin, story, state, chime }, { appearance, overlay, notices, getDisplay }) {
    const { applyTheme, savePrefs, homeLayout, saveHomeLayout } = appearance;
    const { closeSheet, sheetOpen, sheet } = overlay;
    const { toast, busy, phoneOpened } = notices;
    let pageCleanups = [];
    let refreshHandler = null;
    let shownKey = 'floor';
    const places = createPlaces();

    // ———— 手机显示哪一份：楼层入口 = 同层；桌面图标 / 小窗 / 全屏 = 上次的人生
    const contextKey = () => {
        const context = api.context?.get?.();
        return context?.type === 'life' ? `life:${context.lifeId}` : context?.type === 'lives' ? 'lives' : 'floor';
    };
    function enterDesktop() {
        if (!api.lives || !state.root || contextKey() !== 'floor') return null;
        const empty = !api.lives.list().length;
        // 没做开局页的版式包直接进人生。
        if (needsStart(api) && state.pack.screens.start) {
            if (api.isEnabled()) { state.starting = true; if (state.route.id !== 'start' && !isApiDetour(state.route.path)) navigate('start'); }
            return null;
        }
        if (empty && !api.isEnabled()) return null; // 关着的时候不为了看一眼而建档
        state.starting = false;
        const done = busy('正在翻开…');
        return api.context.enterLife().catch(error => toast(lifeErrorText(error))).finally(done);
    }
    /** 主脑手机里的页：mail，或 diary/brain、moments/farmer 这类带住户名的。 */
    const housemate = id => ['brain', 'farmer'].includes(id);
    function onContextChange() {
        const key = contextKey();
        if (key === shownKey) return;
        shownKey = key;
        if (key !== 'floor') state.starting = false;
        state.previous = 'home';
        state.afterUnlock = 'home';
        closeSheet(false);
        // 主脑上下文没有主屏。走 home 会被 navigate 当成离开主脑。
        const path = key === 'life:brain' ? 'chat/' + (api.brain.landing?.() ?? 'brain') : key === 'lives' ? 'lives' : 'home';
        navigate(path, { initial: true });
    }
    const lifeUi = () => ({
        needsStart: () => state.starting,
        started: () => { state.starting = false; },
        restart: () => { state.starting = true; navigate('start'); },
        storyAvailable: () => !!story?.available(),
        goStory: () => story?.open(),
        goLife: () => enterDesktop(),
    });
    function download(fileName, text) {
        const url = state.win.URL.createObjectURL(new state.win.Blob([text], { type: 'application/json' }));
        const link = state.doc.createElement('a');
        link.href = url;
        link.download = fileName;
        link.hidden = true;
        state.root.appendChild(link);
        link.click();
        link.remove();
        state.win.setTimeout(() => state.win.URL.revokeObjectURL(url), 30_000);
    }
    // 聊天图片、动态配图、分享缩略图失联时不留裂图（头像、壁纸、表情各有自己的兜底）。
    function onImageError(e) {
        const img = e.target;
        if (img?.tagName !== 'IMG') return;
        if (img.matches('.lv-sharethumb')) return img.remove();
        if (!img.closest('.lv-shot, .lv-feed-photos')) return;
        const gone = state.doc.createElement('span');
        gone.className = 'lv-paper-photo lv-gone';
        gone.textContent = '图片打不开了';
        img.replaceWith(gone);
    }

    function contactOr(id) {
        const list = api.getContacts();
        return list.some(c => c.id === id) ? id : ((list.find(c => c.kind !== 'group') ?? list[0])?.id ?? '');
    }
    function appApi(app) {
        return {
            data: api, isEnabled: api.isEnabled, on: (event, fn) => scopeOn(event, fn),
            theme: {
                tokens: { ...state.tokens }, mode: state.mode, modePref: state.prefs.mode, packId: state.pack?.id, device: state.root?.dataset.device, prefs: { ...state.prefs },
                availablePacks: () => registry.listPacks().map(({ id, name }) => ({ id, name })),
                availablePalettes: () => state.pack?.capabilities?.palettes ?? [], updateAppearance: savePrefs,
            },
            ui: {
                navigate, back: () => navigate(state.previous || 'home'), pageMemory: places.pageMemory, contactBack: places.contactBack, backTo: places.backTo, toast, busy, sheet, closeSheet, parts: state.pack?.parts, esc: escapeHtml,
                isExpanded: () => !!state.root && state.root.dataset.collapsed !== 'yes',
                canShowSheet: () => !!state.root && state.root.dataset.collapsed !== 'yes' && !privacy.isLocked() && !sheetOpen(),
                onLeave: fn => { pageCleanups.push(fn); }, onRefresh: fn => { refreshHandler = fn; }, refresh: render,
                get route() { return state.route; }, get previous() { return state.previous; }, apps: () => registry.listApps().map(app => namedApp(api, app)), widgets: () => registry.listWidgets(), homeLayout: { get: homeLayout, save: saveHomeLayout },
                storyNow: api.getStoryNow, clockState: () => api.getClockState?.() ?? null,
                displaySettings: getDisplay().displaySettings, chime: chime.ui, life: lifeUi(), download,
                brainPreview(id = 'brain') {
                    const last = live.store.scoped('brain').getPhoneState()?.threads[id]?.hotMessages.findLast(m => !m.displayHidden);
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
        if (state.starting && next.id !== 'lock' && next.id !== 'start' && !isApiDetour(path)) { path = 'start'; next = parsePath(path); }
        if (next.id === 'lock' && !privacy.isLocked()) privacy.lock();
        if (privacy.isLocked()) {
            if (next.id !== 'lock') state.afterUnlock = path || 'home';
            if (!initial && state.route.id === 'lock' && state.root?.dataset.locked === 'yes') return;
            path = 'lock';
            next = parsePath(path);
        }
        const brainPage = next.id === 'mail' || ['diary', 'moments', 'weibo', 'schedule'].includes(next.id) && housemate(path.split('/')[1]);
        if (api.context?.get().lifeId === 'brain' && next.id !== 'lock' && !housemate(next.contact) && !brainPage) {
            const back = api.brain.close();
            if (path === 'list') { path = back; next = parsePath(path); }
        }
        if (['chat', 'meet'].includes(next.id)) next.contact = contactOr(next.contact);
        if (!initial && state.route.id !== next.id) state.previous = state.route.id === 'add-to-home' ? 'settings' : state.route.id === 'settings' ? state.route.path : state.route.id;
        if (next.id !== 'lock' && state.route.id !== 'lock') places.leave(state.route.path, path);
        state.route = { ...next, path };
        render();
        live?.lifeVisits?.wake();
    }

    function render() {
        if (!state.root || !state.pack || live.kernel.isFrozen()) return;
        const locked = privacy.isLocked();
        if (locked && state.root.dataset.locked !== 'yes' && state.slots.toastEl) {
            hostWin.clearTimeout(state.toastTimer);
            state.slots.toastEl.textContent = '';
            state.slots.toastEl.classList.remove('lv-show');
        }
        if (locked) state.route = { ...parsePath('lock'), path: 'lock' };
        places.save(state.slots.pageEl, state.root.dataset.collapsed === 'yes');
        state.root.dataset.locked = locked ? 'yes' : 'no';
        runCleanups();
        closeSheet(false);
        applyTheme();
        const page = state.slots.pageEl;
        page.dataset.page = state.route.id;
        const app = registry.getApp(state.route.id);
        const painter = locked ? state.pack.screens.privacyLock : state.pack.screens[state.route.id] ?? (state.route.id === 'meet' ? state.pack.screens.chat : null);
        const el = page;
        const ctx = appApi(app);
        try {
            if (locked) {
                el.replaceChildren();
                painter?.(el, ctx, state.route);
            } else if (state.route.id === 'add-to-home' && api.isEnabled() && hostWin.location?.href) getDisplay().renderHomeScreenHelp(el);
            else if (painter) painter(el, ctx, state.route);
            else if (app && !app.comingSoon && typeof app.render === 'function') app.render(el, ctx, state.route);
            else el.innerHTML = state.pack.parts.empty({ iconName: 'book', title: `${app?.name ?? '这一页'}　敬请期待`, desc: '这个功能会在后面的版本里开放。', actionHTML: `<button type="button" class="lv-btn lv-paperbtn" data-act="go:home">回主屏</button>` });
        } catch (error) {
            live.kernel.logger.error?.('[蓝图Live] 页面渲染出错', error);
            if (!locked) el.innerHTML = state.pack.parts.empty({ iconName: 'book', title: '这一页出了点问题', desc: String(error?.message ?? error), actionHTML: `<button type="button" class="lv-btn lv-paperbtn" data-act="go:home">回主屏</button>` });
        }
        places.restore(el, state.route.path);
        renderStatus();
        const status = state.slots.windowControlsEl ?? state.slots.statusEl;
        const popButton = status?.querySelector('.lv-pop-status');
        if (getDisplay().canPop() && status && !popButton) status.insertAdjacentHTML('beforeend', `<button type="button" class="lv-pop-status" data-act="pop-window" aria-label="弹出为独立小窗" title="弹出为独立小窗">${state.pack.parts.icon?.('share', 16) ?? '↗'}</button>`);
        else if (!getDisplay().canPop()) popButton?.remove();
        state.pack.renderCapsule?.(state.slots.capsuleEl, { unread: unreadTotal(), enabled: api.isEnabled() });
        if (state.route.id === 'meet') state.pack.screens.meetSheet?.(el, ctx, state.route);
        phoneOpened();
    }

    function renderStatus() {
        const locked = privacy.isLocked();
        state.pack.renderStatus?.(state.slots.statusEl, {
            life: locked ? null : currentLife(api),
            device: state.root.dataset.device, mode: state.mode, storyNow: api.getStoryNow(), clockState: api.getClockState?.() ?? null,
            floor: locked || contextKey() !== 'floor' ? null : api.floor?.status?.() ?? null, canLock: privacy.status().hasPasscode && !locked,
            app: locked ? null : appApi(),
        });
    }

    const unreadTotal = () => api.getContacts().reduce((n, c) => n + api.getUnread(c.id), 0);

    function scheduleRefresh(event) {
        if (!state.root || state.refreshTimer !== null) return;
        state.refreshTimer = hostWin.setTimeout(() => {
            state.refreshTimer = null;
            if (!state.root) return;
            if (privacy.isLocked() && state.root.dataset.locked !== 'yes') render();
            else if (!sheetOpen() && state.route.id === 'chat' && state.route.contact && !api.getContact(state.route.contact)) navigate('home');
            else if (refreshHandler) { try { renderStatus(); refreshHandler(event); } catch (e) { live.kernel.logger.warn?.('[蓝图Live] 局部刷新出错', e); } }
            else if (!sheetOpen()) render();
            state.pack?.renderCapsule?.(state.slots.capsuleEl, { unread: unreadTotal(), enabled: api.isEnabled() });
        }, 0);
    }

    const syncContext = () => { shownKey = contextKey(); };
    return { contextKey, enterDesktop, onContextChange, onImageError, appApi, runCleanups, navigate, render, unreadTotal, scheduleRefresh, syncContext };
}
