// 读「喵喵文生图」导出的画师串（单个或整包 JSON），换成我们的画风。
// 它发请求时是「前置词 → 画面 → 后置词 → 官方画质词」，官方负面词接在自己的负面词前面，这里照样展开。
// 步数和尺寸不照搬：一律用免费的最高档。例图、参考图不收。
import { DRAW_MODELS } from '../transport/adapters/novelai.js';

const HEAVY = 'lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page';
const FURRY = '{worst quality}, distracting watermark, unfinished, bad quality, {widescreen}, upscale, {sequence}, {{grandfathered content}}, blurred foreground, chromatic aberration, sketch, everyone, [sketch background], simple, [flat colors], ych (character), outline, multiple scenes, [[horror (theme)]], comic';
const V5 = {
    quality: { standard: 'very aesthetic, masterpiece, no text', light: 'very aesthetic, amazing quality, no text' },
    uc: { heavy: HEAVY, light: 'lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::', furryFocus: FURRY, humanFocus: HEAVY + ', @_@, mismatched pupils, glowing eyes, bad anatomy' },
};
/** NovelAI 官网的画质词和负面词档位。 */
const PRESETS = {
    'nai-diffusion-5-full': V5,
    'nai-diffusion-5-curated': V5,
    'nai-diffusion-4-5-full': {
        quality: { standard: V5.quality.standard },
        uc: { ...V5.uc, light: 'lowres, artistic error, scan artifacts, worst quality, bad quality, jpeg artifacts, multiple views, very displeasing, too many watermarks, negative space, blank page' },
    },
    'nai-diffusion-4-5-curated': {
        quality: { standard: 'very aesthetic, masterpiece, no text, -0.8::feet::, rating:general' },
        uc: {
            heavy: 'blurry, lowres, upscaled, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, negative space, blank page',
            light: 'blurry, lowres, upscaled, artistic error, scan artifacts, jpeg artifacts, logo, too many watermarks, negative space, blank page',
            humanFocus: 'blurry, lowres, upscaled, artistic error, film grain, scan artifacts, bad anatomy, bad hands, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, @_@, mismatched pupils, glowing eyes, negative space, blank page',
        },
    },
};
const trim = value => String(value ?? '').trim().replace(/[,，\s]+$/, '');
const pick = (table, id) => typeof id === 'string' && Object.hasOwn(table, id) ? table[id] : '';

/** 「Text:」后面是要写进画里的字，NovelAI 要求它在最末尾。 */
function splitText(value) {
    const at = /(?:^|\r?\n)[ \t]*text:(?!:)/i.exec(value);
    return at ? [value.slice(0, at.index), value.slice(at.index + at[0].length).trim()] : [value, ''];
}

function oneString(raw) {
    const prompts = raw?.prompts;
    if (raw?.type !== 'miao-nai-prompts' || ![1, 2].includes(raw.version) || !['positive', 'positiveSuffix', 'negative'].every(key => typeof prompts?.[key] === 'string')) throw new Error('内容不完整');
    // 第 1 版没带参数，按喵喵自己的默认算。
    const p = { model: 'nai-diffusion-4-5-full', sampler: 'k_euler_ancestral', scheduler: 'karras', scale: 5, qualityPreset: 'standard', ucPreset: 'heavy', ...(raw.version === 2 ? raw.parameters : {}) };
    const known = DRAW_MODELS.some(model => model.id === p.model), preset = PRESETS[known ? p.model : 'nai-diffusion-4-5-full'];
    const [before, textA] = splitText(prompts.positive), [after, textB] = splitText(prompts.positiveSuffix);
    if (!trim(before) && !trim(after)) throw new Error('没有画师串');
    const words = [textA, textB].filter(Boolean).join('\n\n');
    const quality = pick(preset.quality, p.qualityPreset), uc = pick(preset.uc, p.ucPreset);
    const slot = /\{画面\}/.test(before + after) ? '' : '{画面}';
    return {
        known,
        style: {
            name: String(raw.name ?? '').trim() || '导入的画师串',
            positive: [trim(before), slot, trim(after), words ? quality.replace(', no text', '') : quality].filter(Boolean).join(', ') + (words ? `\nText: ${words}` : ''),
            negative: [uc, trim(prompts.negative)].filter(Boolean).join(', '),
            model: known ? p.model : '', scale: p.scale, sampler: p.sampler, scheduler: p.scheduler, variety: p.varietyBoost === true,
        },
    };
}

export const isMiao = doc => /^miao-nai-prompt(s|-bundle)$/.test(doc?.type ?? '');

/** → { styles, bad:[坏掉的那几个的名字], moved:[模型我们没有、改成跟着设置走的] } */
export function readMiao(doc) {
    const list = doc.type === 'miao-nai-prompt-bundle' ? doc.version === 1 && Array.isArray(doc.profiles) ? doc.profiles.slice(0, 100) : [] : [doc];
    const styles = [], bad = [], moved = [];
    list.forEach((raw, i) => {
        try {
            const { style, known } = oneString(raw);
            styles.push(style);
            if (!known) moved.push(style.name);
        } catch { bad.push(String(raw?.name ?? '').trim().slice(0, 24) || `第 ${i + 1} 个`); }
    });
    return { styles, bad, moved };
}
