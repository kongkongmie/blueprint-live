// NovelAI 生图：拼请求体、发一次、拆出图片。只管这一次请求，不排队、不重试、不存 key。
import { LiveError } from '../../core/errors.js';
import { unzipFirst } from '../../media/unzip.js';

const ENDPOINT = 'https://image.novelai.net/ai/generate-image';
const ACCOUNT = 'https://api.novelai.net/user/subscription';
export const DRAW_TIMEOUT_MS = 120_000;
const MAX_BYTES = 24 * 1024 * 1024;

// 28 步是 Opus 会员免费的最高一档，两代模型都是。
export const DRAW_MODELS = Object.freeze([
    { id: 'nai-diffusion-4-5-full', name: 'V4.5 Full', steps: 28, scale: 5, rescale: 0 },
    { id: 'nai-diffusion-4-5-curated', name: 'V4.5 Curated', steps: 28, scale: 5, rescale: 0 },
    { id: 'nai-diffusion-5-full', name: 'V5 Full', steps: 28, scale: 5, rescale: 0 },
    { id: 'nai-diffusion-5-curated', name: 'V5 Curated', steps: 28, scale: 5, rescale: 0 },
]);
export const drawModel = id => DRAW_MODELS.find(model => model.id === id) ?? DRAW_MODELS[0];

/** 三种尺寸都不超过一百万像素，Opus 会员的免费额度内。 */
export const DRAW_SIZES = Object.freeze({ tall: [832, 1216], wide: [1216, 832], square: [1024, 1024] });

export const DRAW_SAMPLERS = Object.freeze({ k_euler_ancestral: 'Euler Ancestral', k_euler: 'Euler', k_dpmpp_2m: 'DPM++ 2M', k_dpmpp_2s_ancestral: 'DPM++ 2S Ancestral', k_dpmpp_2m_sde: 'DPM++ 2M SDE', k_dpmpp_sde: 'DPM++ SDE' });
export const DRAW_SCHEDULES = Object.freeze({ karras: 'Karras', native: 'Native', exponential: 'Exponential', polyexponential: 'Polyexponential' });

const join = parts => parts.map(part => String(part ?? '').trim().replace(/^[,，\s]+|[,，\s]+$/g, '')).filter(Boolean).join(', ');

/** 画风里写了 {画面} 就放进那个位置，没写就接在后面。 */
export const composePrompt = (positive, scene) => /\{画面\}/.test(positive)
    ? join(positive.split(/\{画面\}/).flatMap((part, i) => i ? [scene, part] : [part])) : join([positive, scene]);

/** style = { positive, negative, model, scale, rescale, sampler, scheduler, variety }；prompt = { scene, people:[英文], size }。 */
export function drawPlan({ model, style, prompt, seed }) {
    const chosen = drawModel(style.model || model);
    const v5 = chosen.id.startsWith('nai-diffusion-5');
    const [width, height] = DRAW_SIZES[prompt.size] ?? DRAW_SIZES.tall;
    return {
        model: chosen.id, width, height, steps: chosen.steps, seed,
        scale: style.scale ?? chosen.scale, rescale: (v5 ? style.rescaleV5 : undefined) ?? style.rescale ?? chosen.rescale,
        sampler: style.sampler || 'k_euler_ancestral', scheduler: style.scheduler || 'karras',
        variety: style.variety === true && chosen.id.startsWith('nai-diffusion-4-5'), // V5 没有这一项
        prompt: composePrompt(style.positive, prompt.scene), people: prompt.people ?? [],
        negative: join(['nsfw', style.negative]), // 每张都带
    };
}

export function novelaiBody(plan) {
    const captions = text => plan.people.map(person => ({ char_caption: text ?? person, centers: [{ x: 0.5, y: 0.5 }] }));
    return {
        action: 'generate', input: plan.prompt, model: plan.model,
        parameters: {
            params_version: 3, width: plan.width, height: plan.height, scale: plan.scale, sampler: plan.sampler, steps: plan.steps,
            n_samples: 1, seed: plan.seed, noise_schedule: plan.scheduler, negative_prompt: plan.negative, ucPreset: 0, qualityToggle: false,
            sm: false, sm_dyn: false, dynamic_thresholding: false, legacy: false, legacy_v3_extend: false, add_original_image: false,
            controlnet_strength: 1, prefer_brownian: true, deliberate_euler_ancestral_bug: false, cfg_rescale: plan.rescale, uncond_scale: 1,
            skip_cfg_above_sigma: plan.variety ? Math.sqrt(plan.width * plan.height / 1011712) * 58 : null, use_coords: false,
            characterPrompts: plan.people.map(prompt => ({ prompt, uc: '', center: { x: 0.5, y: 0.5 }, enabled: true })),
            v4_prompt: { caption: { base_caption: plan.prompt, char_captions: captions() }, use_coords: false, use_order: true },
            v4_negative_prompt: { caption: { base_caption: plan.negative, char_captions: captions('') } },
        },
    };
}

const REASONS = {
    400: ['rejected', 'NovelAI 不接受这次的内容，换一套画师串或改改画面试试'],
    401: ['auth', 'NovelAI 的 key 不对，请到设置里重新填'],
    402: ['payment', 'NovelAI 的点数不够了，或者没有会员'],
    409: ['server', 'NovelAI 那边出了点问题，过会儿再试'],
    429: ['ratelimit', 'NovelAI 正忙着画别的，过会儿再试'],
};
export function drawFailure(status) {
    const [kind, message] = REASONS[status] ?? (status === 403 ? REASONS[401] : ['server', `NovelAI 暂时画不了（${status}）`]);
    return Object.assign(new LiveError(kind, message), { status, busy: status === 429 });
}

const kindOf = bytes => bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png' : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg'
    : bytes[0] === 0x52 && bytes[8] === 0x57 ? 'image/webp' : '';

export async function imageFrom(bytes) {
    if (!bytes.length || bytes.length > MAX_BYTES) throw new LiveError('empty', 'NovelAI 没有交回图片');
    const raw = bytes[0] === 0x50 && bytes[1] === 0x4b ? await unzipFirst(bytes, MAX_BYTES) : bytes;
    const type = kindOf(raw);
    if (!type) throw new LiveError('empty', 'NovelAI 交回来的不是图片');
    return new Blob([raw], { type });
}

/** 从浏览器直接发给 NovelAI。 */
export async function drawDirect(plan, { key, fetchImpl, signal }) {
    const res = await fetchImpl(ENDPOINT, {
        method: 'POST', signal, credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/x-zip-compressed' },
        body: JSON.stringify(novelaiBody(plan)),
    });
    if (!res.ok) throw drawFailure(res.status);
    return imageFrom(new Uint8Array(await res.arrayBuffer()));
}

/** 酒馆代发只收平铺的几个字段，人物那几段并进主提示词。 */
export const relayBody = plan => ({
    prompt: join([plan.prompt, ...plan.people]), negative_prompt: plan.negative, model: plan.model, width: plan.width, height: plan.height,
    scale: plan.scale, steps: plan.steps, sampler: plan.sampler, scheduler: plan.scheduler, seed: plan.seed, ...(plan.variety && { variety_boost: true }),
});
export async function drawRelay(plan, { relay, signal }) {
    const text = await relay(relayBody(plan), signal);
    let bytes;
    try { bytes = Uint8Array.from(atob(text.trim()), ch => ch.charCodeAt(0)); }
    catch { throw new LiveError('empty', '酒馆没有交回图片'); }
    return imageFrom(bytes);
}

/** 只问账号订阅状态，用来试 key 通不通，不画图。 */
export async function checkKey({ key, fetchImpl, signal }) {
    const res = await fetchImpl(ACCOUNT, { method: 'GET', credentials: 'omit', redirect: 'error', signal, headers: { Authorization: 'Bearer ' + key } })
        .catch(() => { throw new LiveError('network', '连不上 NovelAI，可以试试让酒馆代发'); });
    if (!res.ok) throw new LiveError(res.status === 401 ? 'auth' : 'rejected', res.status === 401 ? '这把 key NovelAI 不认，换一把试试' : 'NovelAI 现在没答应，稍后再试');
}
