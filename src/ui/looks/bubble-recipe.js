// 气泡配方：只收结构化、有限范围值；不允许 CSS/url 或外部贴纸地址。
import { cleanBubbleCss } from './own-css.js';
export const BUBBLE_MARKS = Object.freeze(['ginkgo','tape','stamp','star','ribbon','flower','paw','seal','moon','heart','leaf','spark','shell','letter','bow','dot']);
export const BUBBLE_STYLE_LIMIT = 12;
export const isBubbleStyle = id => typeof id === 'string' && /^look-[a-z0-9]{1,18}$/.test(id);
export const BUBBLE_IMAGE = /^\/user\/files\/bp-live-img-bubble-\d+-[a-z0-9]{1,8}\.(?:png|jpg|webp|gif)$/;
const localImage = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const num = (v, min, max, fallback) => typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
const option = (v, options, fallback) => options.includes(v) ? v : fallback;
const color = (v, fallback) => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v) ? v.toLowerCase() : fallback;
export const cleanBubbleSticker = raw => {
    if (!object(raw)) return null;
    const kind = raw.kind === 'upload' ? 'upload' : 'mark';
    const src = kind === 'mark' ? option(raw.src, BUBBLE_MARKS, '')
        : typeof raw.src === 'string' && (BUBBLE_IMAGE.test(raw.src) || raw.src.length <= 280000 && localImage.test(raw.src)) ? raw.src : '';
    if (!src) return null;
    return { kind, src, anchor: option(raw.anchor, ['tl','tr','bl','br'], 'tr'), x: num(raw.x,-32,64,-6), y: num(raw.y,-32,64,-6), size: num(raw.size,12,72,30), angle: num(raw.angle,-180,180,0), opacity: num(raw.opacity,0,100,100), flip: raw.flip === true, layer: option(raw.layer,['under','over'],'under') };
};
export function cleanBubbleRecipe(raw) {
    if (!object(raw)) return null;
    return { bg: color(raw.bg,'#d7e5ef'), bg2: color(raw.bg2,'#adc6e0'), gradient: raw.gradient === true, angle: num(raw.angle,0,360,135), opacity: num(raw.opacity,0,100,100), glass: raw.glass === true,
        ink: color(raw.ink,''), font: num(raw.font,12,20,15), radius: Array.from({length:4},(_,i)=>num(raw.radius?.[i],0,28,16)),
        padX: num(raw.padX,6,24,13), padY: num(raw.padY,4,18,9), tail: raw.tail === true, border: color(raw.border,'#819cbb'), width: num(raw.width,0,4,0), line: option(raw.line,['solid','dashed','dotted','double'],'solid'), shadow: num(raw.shadow,0,5,0),
        texture: option(raw.texture,['none','paper','dots','lines'],'none'), textureOpacity: num(raw.textureOpacity,0,30,10), repeat: raw.repeat === true,
        stickers: (Array.isArray(raw.stickers) ? raw.stickers.slice(0,3) : []).map(cleanBubbleSticker).filter(Boolean) };
}
export const cleanBubbleDesign = raw => ({ me: cleanBubbleRecipe(raw?.me), ta: cleanBubbleRecipe(raw?.ta) });
export function cleanBubbleStyles(raw) {
    const seen = new Set(), out = [];
    for (const s of Array.isArray(raw) ? raw.slice(0, BUBBLE_STYLE_LIMIT) : []) {
        if (!isBubbleStyle(s?.id) || seen.has(s.id)) continue;
        seen.add(s.id); const design = cleanBubbleDesign(s.design), css = cleanBubbleCss(s.css);
        if (!design.me && !design.ta && !css.me && !css.ta) continue;
        out.push({ id:s.id, name: String(s.name ?? '').trim().slice(0,24) || '我的气泡', design, css });
    }
    return out;
}
// 分享不携带用户本机图片或 data URL（内置贴纸还在）。旧 CSS 的分享仍由原解析器处理。
const SHARE = '蓝图 Live 气泡配方 1\n';
export function writeDesignShare(raw) {
    const design = cleanBubbleDesign(raw.design);
    for (const recipe of Object.values(design)) if (recipe) recipe.stickers = recipe.stickers.filter(s => s.kind === 'mark');
    return SHARE + JSON.stringify({ design, css: cleanBubbleCss(raw.css) });
}
export function readDesignShare(text) {
    if (typeof text !== 'string' || !text.startsWith(SHARE) || text.length > 20000) return null;
    try {
        const body = JSON.parse(text.slice(SHARE.length));
        if (!object(body)) return null;
        const design = cleanBubbleDesign(body.design);
        for (const recipe of Object.values(design)) if (recipe) recipe.stickers = recipe.stickers.filter(s => s.kind === 'mark');
        return { design, css: cleanBubbleCss(body.css) };
    } catch { return null; }
}
