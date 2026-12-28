// 画风：内置两套 + 用户自己的画师串。字怎么写的就怎么发，只有 {画面} 会换成这张图的内容。
import { DRAW_MODELS, DRAW_SAMPLERS, DRAW_SCHEDULES } from '../transport/adapters/novelai.js';
import { makeId } from '../storage/basics.js';
import { cleanQueueUrl } from '../transport/draw-queue/address.js';
import { isMiao, readMiao } from './draw-import.js';
import { chatImageSrc } from '../media/sanitize.js';

const REAL_NEGATIVE = 'lowres, artistic error, worst quality, bad quality, jpeg artifacts, very displeasing, logo, too many watermarks, blank page, multiple views, '
    + 'anime, illustration, painting, sketch, lineart, flat color, cartoon, 3d, cel shading, high contrast, oversaturated, vignetting, dramatic lighting';

export const BUILTIN_STYLES = Object.freeze([
    Object.freeze({ id: 'photo', name: '真实感 · 随手拍', note: '吃的、街景、猫狗、桌上的东西，像手机随手拍的', builtin: true, model: '', scale: 4, rescale: 0.4, rescaleV5: 0.2,
        positive: 'background dataset, no humans, photorealistic, photo (medium), {画面}, casual smartphone photo, candid snapshot, everyday life, natural colors, soft even exposure, realistic texture, no text',
        negative: REAL_NEGATIVE }),
    Object.freeze({ id: 'plain', name: 'NovelAI 原味', note: '不加画师，画人比较稳', builtin: true, model: '',
        positive: '{画面}, very aesthetic, masterpiece, no text',
        negative: 'lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page' }),
]);

export const MAX_STYLES = 200;
const MAX_TEXT = 6000;
const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
const number = (value, min, max) => value === '' || value == null || !Number.isFinite(Number(value)) ? undefined : Math.min(max, Math.max(min, Number(value)));
const text = value => typeof value === 'string' ? value.trim().slice(0, MAX_TEXT) : '';

export function cleanStyle(raw) {
    if (!plain(raw) || !text(raw.positive)) return null;
    const scale = number(raw.scale, 1, 10), rescale = number(raw.rescale, 0, 1);
    return {
        id: typeof raw.id === 'string' && /^style-[\w-]{1,60}$/.test(raw.id) ? raw.id : makeId('style'),
        name: text(raw.name).slice(0, 24) || '没起名的画风', positive: text(raw.positive), negative: text(raw.negative),
        model: DRAW_MODELS.some(model => model.id === raw.model) ? raw.model : '',
        ...(scale !== undefined && { scale }), ...(rescale !== undefined && { rescale }),
        ...(Object.hasOwn(DRAW_SAMPLERS, raw.sampler ?? '') && { sampler: raw.sampler }), ...(Object.hasOwn(DRAW_SCHEDULES, raw.scheduler ?? '') && { scheduler: raw.scheduler }),
        ...((raw.variety === true || raw.variety === 'on') && { variety: true }),
        ...(plain(raw.miao) && ['id', 'from', 'mark'].every(key => typeof raw.miao[key] === 'string') && { miao: { id: raw.miao.id.slice(0, 100), from: raw.miao.from.slice(0, 64), mark: raw.miao.mark.slice(0, 64) } }), // 从喵喵同步来的，见 draw-miao/sync.js
        ...(chatImageSrc(raw.sample) && { sample: raw.sample }), // 样图地址，见 draw-sample.js
    };
}

/** 设置里的生图那一块。key 不在这里，见 draw-key.js。 */
export function drawSettings(raw) {
    const s = plain(raw) ? raw : {};
    const styles = [], seen = new Set();
    for (const item of Array.isArray(s.styles) ? s.styles : []) {
        const style = cleanStyle(item);
        if (!style || seen.has(style.id) || styles.length >= MAX_STYLES) continue;
        seen.add(style.id);
        styles.push(style);
    }
    const known = id => BUILTIN_STYLES.some(style => style.id === id) || seen.has(id);
    return {
        enabled: s.enabled === true,
        feed: s.feed !== false,
        relay: s.relay === true, // 有本机 key 也让酒馆代发
        cloudQueue: s.cloudQueue === true, // 合用 key 的人轮流画，见 draw-line.js
        queueUrl: cleanQueueUrl(s.queueUrl), // 空着就跟喵喵文生图或默认的走
        model: DRAW_MODELS.some(model => model.id === s.model) ? s.model : DRAW_MODELS[0].id,
        daily: s.daily == null || s.daily === '' ? null : Math.trunc(number(s.daily, 1, 200) ?? 1),
        scene: known(s.scene) ? s.scene : 'photo',
        people: known(s.people) ? s.people : 'plain',
        styles,
        used: { date: typeof s.used?.date === 'string' ? s.used.date : '', count: Math.max(0, Math.trunc(Number(s.used?.count) || 0)) },
    };
}

export const listStyles = settings => [...BUILTIN_STYLES, ...settings.styles];
export const styleOf = (settings, id, fallback) => listStyles(settings).find(style => style.id === id) ?? BUILTIN_STYLES.find(style => style.id === fallback);

const KIND = 'blueprint-live-draw-styles';
export const exportStyles = styles => JSON.stringify({ kind: KIND, version: 1, styles: styles.map(({ id, miao, sample, ...rest }) => rest) }, null, 2);
/** 重名就加序号。 */
export function freeName(base, names) {
    let name = base;
    for (let n = 2; names.has(name); n++) name = `${base.slice(0, 20)} ${n}`;
    return name;
}
/** 收我们自己导出的，也收喵喵文生图导出的（单个、整包）。→ { styles, bad, moved } */
export function importStyles(json, taken = []) {
    let doc;
    try { doc = JSON.parse(String(json ?? '').replace(/^\uFEFF/, '')); } catch { throw new Error('这不是画风文件'); }
    const ours = doc?.kind === KIND && Array.isArray(doc.styles);
    if (!ours && !isMiao(doc)) throw new Error('这不是画风文件，认得的是这里导出的和喵喵文生图导出的');
    const found = ours ? { styles: doc.styles, bad: [], moved: [] } : readMiao(doc);
    const names = new Set(taken);
    const styles = found.styles.slice(0, MAX_STYLES).map(item => cleanStyle({ ...item, id: undefined, miao: undefined, sample: undefined })).filter(Boolean).map(style => {
        const name = freeName(style.name, names);
        names.add(name);
        return { ...style, name };
    });
    if (!styles.length) throw new Error('文件里没有能用的画风');
    return { ...found, styles };
}
