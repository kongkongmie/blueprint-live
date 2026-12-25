// 空明手札 · 会动的窗景：素材库 weather/loop-*.mp4。见面页和主屏壁纸共用；静图先垫底，动起来再淡入。
import { RAW } from './materials.js';

const missing = new Map(); // 取不到的窗景 → 几点以后才再试
export const canMove = sky => !(missing.get(sky) > Date.now());
let last = null; // 最近一段留在内存里，来回切页面不重新下载

async function fetchSky(sky, signal) {
    if (last?.sky === sky) return last.blob;
    const response = await fetch(RAW + 'weather/loop-' + sky + '.mp4', { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('loop');
    const blob = await response.blob();
    last = { sky, blob: blob.slice(0, blob.size, 'video/mp4') };
    return last.blob;
}

/** 建一个静音循环的 video 并开始取片。返回 stop；失败时自己收掉并调 onFail。 */
export function playSky(doc, sky, onFail = () => {}) {
    const v = doc.createElement('video'), request = new AbortController();
    let url = '', dead = false, wanted = true;
    v.muted = v.loop = v.playsInline = true;
    v.setAttribute('aria-hidden', 'true');
    v.onplaying = () => v.classList.add('lv-playing');
    const stop = () => {
        if (dead) return;
        dead = true;
        request.abort();
        if (url) URL.revokeObjectURL(url);
        v.pause();
        v.removeAttribute('src');
        v.load();
        v.remove();
    };
    const fail = () => { if (dead) return; missing.set(sky, Date.now() + 60_000); stop(); onFail(); };
    v.onerror = fail;
    const run = on => {
        wanted = on;
        if (dead || !url) return; // 片子还没到，到了再按 wanted 决定放不放
        if (on) v.play().catch(() => {}); else v.pause();
    };
    fetchSky(sky, request.signal).then(blob => {
        if (dead) return;
        v.src = url = URL.createObjectURL(blob);
        run(wanted);
    }).catch(fail);
    return { video: v, sky, stop, run, get dead() { return dead; } };
}

const kept = new WeakMap(); // 根节点 → 主屏正在放的那段
/** 主屏用：页面重画时接着放同一段；手机收起、页面切走就暂停，离开主屏就收掉。 */
export function keepSky(slot, root, { moving, isExpanded, onLeave }) {
    const doc = root.ownerDocument, win = doc.defaultView, sky = slot.dataset.sky;
    const reduce = win.matchMedia('(prefers-reduced-motion: reduce)');
    let one = kept.get(root);
    if (one && (one.dead || one.sky !== sky || one.video.ownerDocument !== doc || !moving)) { one.stop(); kept.delete(root); one = null; }
    if (!moving || !canMove(sky)) return;
    const sync = () => {
        const show = isExpanded() && !doc.hidden && !reduce.matches;
        if (!one && show && canMove(sky)) kept.set(root, one = playSky(doc, sky));
        if (!one || one.dead) return;
        if (one.video.parentNode !== slot) slot.append(one.video);
        one.run(show);
    };
    sync();
    const observer = new win.MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['data-collapsed'] });
    doc.addEventListener('visibilitychange', sync);
    reduce.addEventListener('change', sync);
    onLeave(() => {
        observer.disconnect();
        doc.removeEventListener('visibilitychange', sync);
        reduce.removeEventListener('change', sync);
        const mine = one;
        if (mine) setTimeout(() => { if (!mine.video.isConnected) mine.stop(); }, 80);
    });
}
