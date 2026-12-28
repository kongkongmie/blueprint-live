import { backgroundFor, parseGallery, shownName } from '../../../src/apps/kit.js';
import { feedLabel } from '../../../src/apps/feed-view.js';
import { RAW } from '../materials.js';
import { btn, esc, icon } from '../parts.js';
import { wire } from './shared.js';
import { keepOrbit } from '../orbit.js';
import { keepSky } from '../sky-motion.js';
import { playOpening } from '../opening.js';
import { SKIES, skyShelf, stockSkies } from './meet-sky.js';

// 版式包自己画的主屏底子。没挑过壁纸就是星环。
const DRAWN = [['live:orbit', '星环'], ['live:paper', '素纸']];
const HOME = { target: 'home', source: 'live:orbit', mask: 0, blur: 0 };
const drawn = source => source.startsWith('live:');

const titles = { home: '主屏壁纸', chat: '聊天背景' };
const enabled = ctx => ctx.isEnabled() && ctx.theme.prefs.onlineAssets !== false && globalThis.navigator?.onLine !== false;
const sourceUrl = (source, cover) => source.startsWith('sky:') ? RAW + 'weather/' + source.slice(4) + '.webp' : /^(?:data:|\/)/.test(source) ? source : RAW + (cover ? 'covers/' : 'wallpapers/') + encodeURIComponent(source);
function layer({ source, mask, blur }, cover) {
    return `<span aria-hidden="true" class="lv-backdrop" data-bg="${esc(sourceUrl(source, cover))}"${source.startsWith('sky:') ? ` data-sky="${esc(source.slice(4))}"` : ''} data-print="paper" data-photo="${esc(sourceUrl(source, cover))}" style="--lv-wash:${mask}%;--lv-soften:${blur}px"></span>`;
}
/** 整块重画时把原来那层壁纸搬回去，图不用重新载入，就不会闪。data-bg 是给它认人的：data-photo 载入失败会被摘掉。 */
export function keepBackdrop(root, paint) {
    const old = root.querySelector?.('.lv-backdrop');
    paint();
    const next = old?.dataset && root.querySelector('.lv-backdrop');
    // 图读完了或还在路上才搬；读完却没标记的（素材层中途重装过）换新的，免得一直不显示。
    if (next && next !== old && (old.dataset.loaded || old.querySelector('img')?.complete === false)
        && next.dataset.bg === old.dataset.bg && next.dataset.sky === old.dataset.sky
        && next.getAttribute('style') === old.getAttribute('style')) next.replaceWith(old);
}
/** 图读完了却没标记的壁纸：重画时换新的。 */
export const staleBackdrop = node => node.matches('.lv-backdrop') && !node.dataset.loaded && node.querySelector('img')?.complete === true;
export function backdrop(ctx, target) {
    if (!ctx.theme?.prefs?.backgrounds?.length || !ctx.isEnabled()) return '';
    const bg = backgroundFor(ctx.theme.prefs.backgrounds, target, enabled(ctx));
    return bg ? layer(bg, target === 'cover') : '';
}

/** 主屏最底下那层：星环、素纸或一张壁纸。返回 HTML，星环的画布由 mountHome 放进去。 */
export function homeBackdrop(ctx) {
    const bg = (ctx.isEnabled() && backgroundFor(ctx.theme?.prefs?.backgrounds ?? [], 'home', enabled(ctx))) || HOME;
    return drawn(bg.source) ? `<div class="lv-homescene" data-scene="${bg.source.slice(5)}" aria-hidden="true"></div>` : layer(bg, false);
}
export function mountHome(el, ctx) {
    playOpening(ctx);
    const slot = el.querySelector?.('.lv-homescene[data-scene=orbit],.lv-backdrop[data-sky]');
    const root = slot?.closest?.('#bp-live-root');
    if (!root) return;
    const moving = ctx.theme.prefs.dynamicSky !== false;
    if (slot.dataset.sky) return keepSky(slot, root, { moving, isExpanded: ctx.ui.isExpanded, onLeave: ctx.ui.onLeave });
    try {
        const canvas = keepOrbit(root, { mode: ctx.theme.mode, moving, isExpanded: ctx.ui.isExpanded, onLeave: ctx.ui.onLeave });
        if (canvas) slot.append(canvas);
    } catch { /* 没有 WebGL：只剩纸色 */ }
}

export function openGallery(ctx, kind) {
    const { data, theme, ui } = ctx;
    if (!ctx.isEnabled()) return ui.toast('请先开启小手机');
    const saved = theme.prefs.backgrounds || [];
    const cover = kind === 'cover', isHome = kind === 'home';
    const contacts = kind === 'chat' ? `<label class="lv-field">使用范围<select name="scope"><option value="chat">所有聊天</option>${data.getContacts().map(c => `<option value="chat:${esc(c.id)}">仅 ${esc(shownName(c))}</option>`).join('')}</select></label>` : '';
    const title = kind === 'cover' ? feedLabel(ctx.data, 'moments') + '封面' : titles[kind];
    const control = (key, label, max) => `<label>${label}<input type="range" name="${key}" min="0" max="${max}"><output></output></label>`;
    const sheet = ui.sheet(`<div class="lv-gallery"><h2>${title}</h2>${contacts}
        <div class="lv-mat"></div><div class="lv-tuning">${control('mask', '遮罩', 95)}${control('blur', '模糊', 18)}</div>
        <label class="lv-paperbtn lv-gallery-file">${icon('image', 17)} 上传本地图片<input type="file" class="lv-filepick" accept="image/png,image/jpeg,image/webp,image/gif"></label>
        ${isHome ? `<div class="lv-collection" data-drawn>${DRAWN.map(([id, name]) => btn('drawn:' + id, `<span data-drawn="${id.slice(5)}"></span>${name}`, 'lv-art-pick')).join('')}</div>` : ''}<h3>图库${isHome ? '<small>　窗景是动态的，后面的照片是静态的</small>' : ''}</h3><div class="lv-collection">正在读取图库…</div>
        <div class="lv-sheetactions">${btn('reset-bg', '恢复默认', 'lv-paperbtn')}${btn('close', '取消')}${btn('apply-bg', '应用', 'lv-primary')}</div></div>`, { ariaLabel: title });
    const q = sel => sheet.querySelector(sel);
    const grid = q('.lv-collection:not([data-drawn])');
    const mat = q('.lv-mat');
    const apply = q('[data-act=apply-bg]');
    let target, current, items = [], upload = 0;
    function draw() {
        const own = drawn(current.source);
        q('.lv-tuning').hidden = own;
        for (const b of sheet.querySelectorAll('[data-drawn] button')) b.setAttribute('aria-pressed', b.dataset.act === 'drawn:' + current.source);
        mat.innerHTML = own ? `<span class="lv-mat-drawn" data-drawn="${current.source.slice(5)}"></span>` : current.source ? layer(current, cover) : `<span>${target === kind ? '选择一张图片' : '沿用全局背景'}</span>`;
        for (const b of grid.querySelectorAll('button')) b.setAttribute('aria-pressed', items[b.dataset.act.split(':')[1]].source === current.source);
        for (const key of ['mask', 'blur']) {
            const input = q(`[name=${key}]`);
            input.value = current[key];
            input.nextElementSibling.textContent = current[key] + (key === 'mask' ? '%' : 'px');
        }
        apply.disabled = !current.source;
    }
    function selectScope() {
        upload++;
        target = q('[name=scope]')?.value || kind;
        current = { target, source: isHome ? HOME.source : '', mask: cover ? 12 : isHome ? 12 : 50, blur: 0, ...saved.find(b => b.target === target) };
        q('[data-act=reset-bg]').textContent = target === kind ? '恢复默认' : '沿用全局';
        draw();
    }
    async function save(reset) {
        if (!reset && mat.querySelector('[data-unavailable]')) return ui.toast('图片不可用，请换一张');
        const backgrounds = saved.filter(b => b.target !== target);
        if (!reset) backgrounds.push(current);
        try { await theme.updateAppearance({ backgrounds }); if (!reset && target === 'home' && current.source !== (saved.find(b => b.target === 'home') ?? HOME).source) data.feats?.changedWallpaper(); ui.toast(reset ? '已恢复' : '背景已更新'); }
        catch { ui.toast('保存失败，请重试'); }
    }
    selectScope();
    wire(sheet, {
        'choose-bg': index => { upload++; if (drawn(current.source)) current.mask = 12; current.source = items[index].source; draw(); },
        drawn: source => { upload++; current.source = source; draw(); },
        'reset-bg': () => save(true), 'apply-bg': () => save(false),
    }, {
        input: ({ target: input }) => {
            if (input.type !== 'range') return;
            current[input.name] = input.valueAsNumber;
            const mask = input.name === 'mask';
            input.nextElementSibling.textContent = input.value + (mask ? '%' : 'px');
            mat.firstElementChild.style.setProperty(mask ? '--lv-wash' : '--lv-soften', input.nextElementSibling.textContent);
        },
        change: async ({ target: input }) => {
            if (input.name === 'scope') return selectScope();
            if (!input.files?.length) return;
            const attempt = ++upload;
            apply.disabled = true;
            try {
                const src = await data.uploadBackground(input.files[0]);
                if (attempt !== upload || !sheet.isConnected) return;
                current.source = src;
                if (src.startsWith('data:')) ui.toast('上传失败，改用内嵌小图');
            } catch (e) { ui.toast(e.message); }
            finally { input.value = ''; if (attempt === upload && sheet.isConnected) draw(); }
        },
    });
    if (!enabled(ctx)) { grid.textContent = '在线素材已关闭或离线，仍可使用本地图片。'; return; }
    const abort = new AbortController();
    ui.onLeave(() => abort.abort());
    const read = file => fetch(RAW + file, { signal: abort.signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' }).then(res => res.ok ? res.json() : null);
    Promise.all([read('gallery.json'), cover ? null : read('weather/skies.json').then(stockSkies).catch(() => {})])
        .then(([json]) => {
            if (!sheet.isConnected || !enabled(ctx)) return;
            items = [...(cover ? [] : skyShelf().map(key => ({ title: SKIES[key][0], source: 'sky:' + key }))), ...parseGallery(json, cover).filter(item => cover || !SKIES[item.source.replace(/\.\w+$/, '')])];
            if (!items.length) throw new Error('empty');
            grid.innerHTML = items.map(({ title, source }, i) => btn('choose-bg:' + i, `<span data-print="paper" data-photo="${esc(sourceUrl(source, cover))}"></span>${esc(title)}`, 'lv-art-pick')).join('');
            draw();
        }).catch(() => { grid.textContent = '图库暂时打不开，仍可上传本地图片。'; });
}
