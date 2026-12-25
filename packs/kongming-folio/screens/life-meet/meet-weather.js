import { RAW } from '../../materials.js';
import { canMove, playSky } from '../../sky-motion.js';
import { SUNNY } from '../meet-sky.js';

export const base = RAW + 'weather/';
export const online = ctx => ctx.isEnabled() && ctx.theme.prefs.onlineAssets !== false && globalThis.navigator?.onLine !== false;
const fallback = (ctx, sky) => new URL('../../media/' + (ctx.theme.mode === 'night' && !SUNNY.has(sky) ? 'rain-night' : 'sun') + '.webp', import.meta.url).href;

export function createMeetWeather() {
    const missing = new Set(); // 这次运行里取不到的素材，不再反复请求
    const photo = (ctx, sky, lazy = '') => `<img ${lazy}data-weather="${sky}" src="${online(ctx) && !missing.has(base + sky + '.webp') ? base + sky + '.webp' : fallback(ctx, sky)}" alt="">`;

    function watchWeather(el, ctx) {
        const fail = e => {
            if (!e.target.matches?.('img[data-weather]')) return;
            const still = fallback(ctx, e.target.dataset.weather);
            if (e.target.src === still) return;
            if (e.target.src.startsWith(base)) missing.add(e.target.src);
            e.target.src = still;
        };
        el.addEventListener('error', fail, true);
        ctx.ui.onLeave(() => el.removeEventListener('error', fail, true));
    }
    function motion(el, ctx) {
        const doc = el.ownerDocument, win = doc.defaultView;
        const reduce = win.matchMedia('(prefers-reduced-motion: reduce)');
        let movie;
        const stop = () => { movie?.stop(); movie = null; };
        function sync() {
            const panel = el.querySelector('.lv-scene');
            if (movie && movie.video.parentNode !== panel) stop();
            if (!panel || !canMove(panel.dataset.sky) || !online(ctx) || !ctx.ui.isExpanded() || doc.hidden || reduce.matches || ctx.theme.prefs.dynamicSky === false) return stop();
            if (movie) return;
            movie = playSky(doc, panel.dataset.sky, () => { movie = null; });
            panel.append(movie.video);
        }
        const observer = new win.MutationObserver(sync);
        observer.observe(el.closest('#bp-live-root'), { attributes: true, attributeFilter: ['data-collapsed'] });
        reduce.addEventListener('change', sync);
        doc.addEventListener('visibilitychange', sync);
        ctx.ui.onLeave(() => {
            observer.disconnect();
            reduce.removeEventListener('change', sync);
            doc.removeEventListener('visibilitychange', sync);
            stop();
        });
        return sync;
    }

    return { photo, watchWeather, motion };
}
