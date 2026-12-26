// 空明手札 · 开场：第一次打开手机时放一次，贴着星环飞，最后落进主屏（或开局页）右上角那圈真的星环。
// 片子里没有主屏：它盖在真页面上面，放到最后变透明。片尾镜头按 orbit.js 的 hub / roll / lean 反推，都以画面宽为单位；
// 改 orbit.js 里那几个数，要用 蓝图Live_周边/素材与字体/开场动画/ 的脚本重渲。
import { RAW } from './materials.js';

const FILM = RAW + 'opening/ring.mp4';
const RATIO = 2000 / 900; // 片子高比宽
const ABOVE = .16; // 片子比星环画布往上多出来的一截，几倍画面宽
const HUB = [1.13, .60]; // 环心，几倍画面宽，从画布左上角量
const DAWN = 8.5, LEAVE = 9.55, FADE = 1; // 秒：白天从环心亮开、开始变透明、用多久
const PATIENCE = 6000, LIMIT = 14000; // 第一次等片子：到 6 秒看进度，眼看能在 14 秒内取完就接着等，不然先让人用手机

let root = null, film = null, show = null;

export const opened = ctx => ctx.data.getSettings().opening?.seen === true;
export const attachOpening = el => { root = el; };
export function detachOpening() {
    show?.stop();
    film?.drop();
    root = film = null;
}

function allowed(ctx) {
    const win = root?.ownerDocument.defaultView, prefs = ctx.theme.prefs;
    return !!win && ctx.isEnabled() && prefs.onlineAssets !== false && prefs.dynamicSky !== false && win.navigator.onLine !== false
        && !win.navigator.connection?.saveData && !win.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 取片，留在内存里到放完。关总开关或卸下手机就断开。 */
function fetchFilm(ctx) {
    if (film) return film;
    const request = new AbortController(), scope = ctx.data.scope();
    const one = film = { url: '', part: 0, ready: null, drop() {
        request.abort();
        scope.dispose();
        if (one.url) URL.revokeObjectURL(one.url);
        if (film === one) film = null;
    } };
    scope.on('enabled:changed', ({ enabled }) => { if (!enabled) { show?.stop(); one.drop(); } });
    one.ready = fetch(FILM, { signal: request.signal, credentials: 'omit', referrerPolicy: 'no-referrer' }).then(async response => {
        if (!response.ok) throw new Error('opening');
        const total = Number(response.headers.get('content-length')), reader = response.body.getReader(), pieces = [];
        for (let size = 0; ;) {
            const { done, value } = await reader.read();
            if (done) break;
            pieces.push(value);
            size += value.length;
            if (total) one.part = Math.min(1, size / total);
        }
        if (request.signal.aborted) return '';
        return one.url = URL.createObjectURL(new Blob(pieces, { type: 'video/mp4' }));
    }).catch(() => { one.drop(); return ''; });
    return one;
}

/**
 * 页面画好时和手机翻开时各问一次。头一回先盖住等片子；没等到就放人进去，片子接着取，下次翻开再放。
 * @param {{ opened?: boolean, again?: boolean }} how opened：手机刚翻开；again：外观里点了「再看一次」
 */
export function playOpening(ctx, { opened: fresh = false, again = false } = {}) {
    if (!root || show || !ctx.ui.isExpanded() || ctx.data.privacyLock?.isLocked?.()) return false;
    if (!again && (opened(ctx) || !['home', 'start'].includes(ctx.ui.route?.id))) return false;
    if (!allowed(ctx)) return false;
    const tried = ctx.data.getSettings().opening?.tried === true;
    const got = fetchFilm(ctx);
    if (!again && tried && !(fresh && got.url)) return false; // 上回没等到：这回不挡路，取好了等下次翻开
    stage(ctx, got, again);
    return true;
}

function stage(ctx, got, again) {
    const doc = root.ownerDocument, win = doc.defaultView, screen = root.querySelector('.lv-screen');
    const save = patch => { if (!again) void Promise.resolve(ctx.data.updateSettings({ opening: patch })).catch(() => {}); };
    const box = doc.createElement('div');
    box.className = 'lv-opening';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', '开场动画');
    box.innerHTML = '<i class="lv-opening-star" aria-hidden="true"></i><video playsinline aria-hidden="true"></video><span class="lv-opening-dawn" aria-hidden="true"></span>'
        + '<div><button type="button" data-opening="sound" aria-pressed="false" hidden>打开声音</button><button type="button" data-opening="skip">跳过</button></div>';
    const video = box.querySelector('video'), dawn = box.querySelector('.lv-opening-dawn'), star = box.querySelector('.lv-opening-star'), sound = box.querySelector('[data-opening=sound]'), controls = sound.parentNode;
    const day = ctx.theme.mode !== 'night';
    let dead = false, frame = 0, wait = 0, leaving = 0;
    video.muted = true;

    /** 对准底下真的星环：同宽、同顶。换过壁纸或横着的宽屏没有环可对，居中铺满就好。 */
    function fit() {
        const slot = root.querySelector('.lv-homescene[data-scene=orbit], .lv-startscene'), outer = box.getBoundingClientRect();
        const zoom = outer.width / box.offsetWidth || 1; // 窗口小的时候整台手机是缩着显示的，换回手机里的尺寸再算
        const local = rect => ({ left: (rect.left - outer.left) / zoom, top: (rect.top - outer.top) / zoom, width: rect.width / zoom, height: rect.height / zoom });
        const all = local(outer), at = slot && local(slot.getBoundingClientRect());
        const lined = at?.width > 0 && all.height / all.width > 1.25;
        const width = lined ? at.width : Math.max(all.width, all.height / RATIO);
        const left = lined ? at.left : (all.width - width) / 2, top = lined ? at.top : Math.min(0, (all.height - width * RATIO) * .3) + ABOVE * width;
        video.style.cssText = `width:${width}px;height:${width * RATIO}px;left:${left}px;top:${top - ABOVE * width}px`;
        return { x: left + HUB[0] * width, y: top + HUB[1] * width, far: Math.hypot(all.width + width, all.height) * 1.15, lined };
    }
    function stop() {
        if (dead) return;
        dead = true;
        win.cancelAnimationFrame(frame);
        win.clearTimeout(wait);
        win.removeEventListener('keydown', onKey, true);
        video.pause();
        video.removeAttribute('src');
        video.load();
        box.remove();
        if (show?.box === box) show = null;
        if (again || opened(ctx)) got.drop();
    }
    function leave(ms = 350) {
        if (dead || leaving) return;
        leaving = win.performance.now() + ms;
        box.style.transition = `opacity ${ms}ms`;
        box.style.opacity = '0';
        box.style.pointerEvents = 'none';
        wait = win.setTimeout(stop, ms + 40);
    }
    const onKey = event => { if (event.key === 'Escape') { event.stopPropagation(); leave(); } };
    function tick() {
        if (dead) return;
        if (!ctx.isEnabled() || !ctx.ui.isExpanded() || root?.dataset.locked === 'yes' || box.ownerDocument !== doc) return stop();
        frame = win.requestAnimationFrame(tick);
        star.style.opacity = String(.35 + .65 * got.part);
        const now = video.currentTime;
        if (leaving || !now) return;
        const at = fit();
        if (day && at.lined && now > DAWN) {
            const k = Math.min(1, (now - DAWN) / (LEAVE - DAWN)), r = k * k * (3 - 2 * k) * at.far;
            const mask = `radial-gradient(circle at ${at.x}px ${at.y}px,#000 ${r * .8}px,transparent ${r}px)`;
            dawn.style.display = 'block';
            dawn.style.webkitMaskImage = dawn.style.maskImage = mask;
        }
        if (now < LEAVE) return;
        box.style.pointerEvents = 'none';
        controls.hidden = true;
        box.style.opacity = String(Math.max(0, 1 - (now - LEAVE) / FADE));
        // 画面走完，开着声音就让琴声自己收尾
        if (video.ended || (now > LEAVE + FADE && video.muted)) stop();
    }
    box.addEventListener('click', event => {
        event.stopPropagation();
        if (event.target !== sound) return leave();
        video.muted = !video.muted;
        sound.textContent = video.muted ? '打开声音' : '静音';
        sound.setAttribute('aria-pressed', String(!video.muted));
    });
    win.addEventListener('keydown', onKey, true);
    screen.append(box);
    show = { box, stop }; // 先登记再开始：tick 里可能当场就收掉
    tick();
    if (dead) return;
    const since = Date.now();
    (function patient(ms) {
        wait = win.setTimeout(() => {
            const spent = Date.now() - since;
            if (got.part && spent / got.part < LIMIT) return patient(500);
            save({ tried: true });
            leave(600);
        }, ms);
    })(PATIENCE);
    void got.ready.then(async url => {
        if (dead || leaving) return;
        if (!url) { save({ tried: true }); return leave(); }
        win.clearTimeout(wait);
        video.onerror = () => leave();
        video.src = url;
        try { await video.play(); } catch { return leave(); }
        if (dead) return;
        box.dataset.rolling = '';
        sound.hidden = false;
        save({ seen: true });
    });
}
