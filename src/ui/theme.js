import { cleanBackgrounds } from '../media/backgrounds.js';
import { cleanLook } from './looks/choice.js';
import { cleanBubbleCss } from './looks/own-css.js';
import { cleanBubbleDesign, cleanBubbleStyles, isBubbleStyle } from './looks/bubble-recipe.js';
// 主题引擎（内核）：由日 / 夜各 9 个蓝图种子色派生标准 --lv-* 语义 token，保证可读对比度。
// 纯函数，不碰 DOM；版式包的装饰 token 走自己的 deriveTokens（见 界面\版式包接口草案 §2.4）。
// 由 P0 原型 界面\空明手札\theme.js 抽出，行为不变。

export const SEED_NAMES = ['surface', 'sheet', 'ink', 'accent', 'onAccent', 'gold', 'highlight', 'border'];

export const PALETTES = {
    empty: ['#fbfaf7 #f2f0eb #26292e #3d5a80 #ffffff #a5803f #9cc0e6 #dcd7ce', '#16181c #1f2228 #e8e6e1 #8fb3de #0f151d #d4b27a #6f8fb8 #363b44'],
    tide: ['#f6fafb #ecf4f6 #1f3440 #2c7489 #f7fdff #a3803f #8fd3dc #cfe2e7', '#0f1a20 #16242b #e2eff2 #7fcfdc #0b1a1f #d9b878 #4fa8b8 #2a3d45'],
    fern: ['#f1f0db #e4e6cd #142e29 #124c44 #fff4d8 #a84125 #f2a372 #b6bca3', '#142622 #203630 #f1efcf #afd5ad #102b25 #ffa77d #d98d69 #445e52'],
    plum: ['#fbf2ee #f0dfda #382b39 #74445c #fff8f2 #92613b #d8aabb #d1bcb9', '#241d24 #322833 #efdee4 #d7a5bd #372134 #dbad83 #b47f97 #53424f'],
};

export function seedsFor(key, mode) {
    const values = (PALETTES[key] ?? PALETTES.empty)[mode === 'night' ? 1 : 0].split(' ');
    return { ...Object.fromEntries(SEED_NAMES.map((n, i) => [n, values[i]])), surfaceAlpha: 1 };
}

const get = name => `var(--lv-${name})`;
const mix = (a, b, p) => `color-mix(in srgb, ${get(a)} ${p}%, ${get(b)})`;
const HEX6 = /^#[0-9a-f]{6}$/i;
const HEX_ANY = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
const fullHex = value => (value.length === 4 ? `#${[...value.slice(1)].map(c => c + c).join('')}` : value);

function luminance(value) {
    const [r, g, b] = fullHex(value).slice(1).match(/../g).map(c => {
        const n = parseInt(c, 16) / 255;
        return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** fg 在 bg 上对比度不够时退到黑 / 白。 */
export function legible(fg, bg, threshold = 4.5) {
    const a = luminance(fg), b = luminance(bg);
    if ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= threshold) return fg;
    return (b + 0.05) / 0.05 >= 1.05 / (b + 0.05) ? '#000000' : '#ffffff';
}

export function cleanSeeds(s, short = false) {
    const out = {};
    for (const n of SEED_NAMES) if ((short ? HEX_ANY : HEX6).test(s?.[n])) out[n] = fullHex(s[n]);
    if (Number.isFinite(s?.surfaceAlpha)) out.surfaceAlpha = Math.min(1, Math.max(0, s.surfaceAlpha));
    return out;
}

/** 标准语义 token 全表（键带 --lv- 前缀）。 */
export function baseTokens(seeds, mode = 'day') {
    const s = { ...seedsFor('empty', mode), ...cleanSeeds(seeds, true) };
    const t = Object.fromEntries(SEED_NAMES.map(n => [n === 'onAccent' ? 'on-accent' : n, s[n]]));
    t.ink = legible(t.ink, t.surface);
    t['on-accent'] = legible(t['on-accent'], t.accent);
    Object.assign(t, {
        'surface-alpha': s.surfaceAlpha,
        'surface-a': `color-mix(in srgb, ${s.surface} ${100 * s.surfaceAlpha}%, transparent)`,
        'ink-2': mix('ink', 'surface', 86), 'ink-muted': mix('ink', 'surface', 72),
        'sheet-2': mix('sheet', 'ink', 94), raise: mix('surface', 'ink', 97),
        veil: 'color-mix(in srgb, #11151c 48%, transparent)',
        'accent-ink': legible(s.accent, s.surface), 'accent-soft': mix('accent', 'sheet', 12),
        'gold-ink': legible(s.gold, s.surface, 3.8) === s.gold ? s.gold : mix('gold', 'ink', 60),
        'gold-soft': mix('gold', 'surface', 13), 'highlight-soft': mix('highlight', 'sheet', 13),
        'border-soft': mix('border', 'surface', 76), focus: get('accent-ink'),
        danger: mode === 'night' ? '#ffc3ac' : '#9d362c', 'danger-soft': mix('danger', 'surface', 13),
        ok: mode === 'night' ? '#afd5ad' : '#376442', 'ok-soft': mix('ok', 'surface', 13),
        'bubble-me': mix('accent', 'surface', 12), 'bubble-me-ink': mix('accent-ink', 'ink', 80),
        'bubble-ta': get('sheet'), 'bubble-ta-ink': get('ink'),
        'r-s': '6px', 'r-m': '13px', 'r-l': '32px', 'r-pill': '999px', clear: 'transparent',
        'shadow-1': `0 3px 12px -5px ${mix('ink', 'clear', 25)}`,
        'shadow-2': `0 16px 48px -12px ${mix('ink', 'clear', 42)}`,
        'font-sans': '"Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif',
        'font-serif': 'Georgia,"Songti SC","STSong","SimSun",serif',
        'font-mono': 'Consolas,"Microsoft YaHei UI",monospace',
        'font-title': get('font-serif'), 'font-num': get('font-serif'),
    });
    return Object.fromEntries(Object.entries(t).map(([k, v]) => [`--lv-${k}`, v]));
}

/** 给版式包 deriveTokens 用的工具集。 */
export const colorUtils = { get, mix, legible };

export const APPEARANCE_DEFAULTS = Object.freeze({
    mode: 'follow', theme: 'blueprint', blueprint: 'empty', bubble: 'soft', font: 'A', text: 'm', dynamicSky: true, onlineAssets: true, icons: 'tile', photo: '', colors: { day: {}, night: {} },
    bubbleMe: '', bubbleTa: '', frameMe: '', frameTa: '', bubbleCss: { me: '', ta: '' }, // 空 = 照 bubble、不戴框
});
export const APPEARANCE_OPTIONS = Object.freeze({
    mode: ['follow', 'day', 'night'], theme: ['blueprint', 'fern', 'plum', 'custom'], blueprint: ['empty', 'tide'],
    bubble: ['soft', 'line', 'solid'], font: ['A', 'B', 'C', 'D'], text: ['s', 'm', 'l', 'xl'], dynamicSky: [true, false], onlineAssets: [true, false], icons: ['tile', 'line'],
});

/** 用户自己导入的字体，只认存进本机用户文件夹的那种。 */
export const FONT_FILE = /^\/user\/files\/bp-live-font-[a-z0-9-]+\.(?:ttf|otf|woff2?)$/;

/** 用户自己填的网络字体：只收不带账号的 https。 */
function cleanFontLink(raw) {
    try {
        const url = new URL(raw.url);
        if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 1000) return null;
        return { url: url.href, name: String(raw.name || '网络字体').slice(0, 60) };
    } catch { return null; }
}

/** 外观偏好校验：未知值回默认；自定义色只收 #rrggbb。 */
export function validAppearance(raw) {
    const v = structuredClone(APPEARANCE_DEFAULTS);
    v.backgrounds = cleanBackgrounds(raw?.backgrounds);
    for (const [k, allowed] of Object.entries(APPEARANCE_OPTIONS)) if (allowed.includes(raw?.[k])) v[k] = raw[k];
    for (const k of ['bubbleMe', 'bubbleTa', 'frameMe', 'frameTa']) v[k] = cleanLook(raw?.[k]);
    v.bubbleCss = cleanBubbleCss(raw?.bubbleCss);
    v.bubbleDesign = cleanBubbleDesign(raw?.bubbleDesign);
    v.bubbleStyles = cleanBubbleStyles(raw?.bubbleStyles);
    for (const k of ['bubbleMe','bubbleTa']) if (isBubbleStyle(v[k]) && !v.bubbleStyles.some(s => s.id === v[k])) v[k] = 'soft';
    const own = raw?.fontFile;
    v.fontFile = FONT_FILE.test(own?.path) ? { path: own.path, name: String(own.name ?? '').slice(0, 60) } : null;
    v.fontLink = cleanFontLink(raw?.fontLink);
    // D 是自定义字体，来源三选一。0.3.27 以前 E 是导入的文件、D 是系统黑体，照原样接过来。
    if (raw?.font === 'E') v.font = v.fontFile ? 'D' : 'A';
    const from = raw?.font === 'E' ? 'file' : raw?.fontFrom;
    v.fontFrom = from === 'file' && v.fontFile || from === 'link' && v.fontLink ? from : 'system';
    for (const m of ['day', 'night']) v.colors[m] = cleanSeeds(raw?.colors?.[m]);
    return v;
}

/** 当前生效的种子：蓝图宿主下发 > 内置 / 自定义色板。 */
export function resolveSeeds(prefs, mode, hostSeeds = {}) {
    const key = prefs.theme === 'blueprint' || prefs.theme === 'custom' ? prefs.blueprint : prefs.theme;
    const seeds = prefs.theme === 'blueprint' && hostSeeds[mode] ? { ...hostSeeds[mode] } : seedsFor(key, mode);
    if (prefs.theme === 'custom') Object.assign(seeds, prefs.colors[mode]);
    return seeds;
}

export function resolveMode(prefs, hostMode, override = null) {
    return override || (prefs.mode === 'follow' ? (hostMode === 'night' ? 'night' : 'day') : prefs.mode);
}
