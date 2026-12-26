// 识图与发图：图片走哪条路、智谱一键配置、换了接口就丢掉旧 key。
import { VISION_PRESETS } from '../transport/adapters/vision.js';
import { createVisionLines, sameVisionTarget } from './vision-lines.js';

export { sameVisionTarget };

export const dropStaleKey = (next, current) => !Object.hasOwn(next, 'key') && !sameVisionTarget({ ...current, ...next }, current)
    ? { ...next, key: '' } : next;

export function createVisionApi({ ctx, kernel, getSettings, subApi, update, mutate, settings }) {
    const lines = createVisionLines({ getSettings: settings, mutate });
    const { zhipu: zhipuSaved, ...visionLines } = lines;
    return {
        visionLines,
        imageDelivery() {
            if (!kernel.isEnabled() || !getSettings().api.modelImages.enabled) return 'text';
            const delivery = subApi.imageDelivery();
            if (delivery) return delivery;
            return ctx.vision.enabled() ? 'assistant' : 'text';
        },
        retryVision: ctx.vision.retry,
        testVision: ctx.vision.test,
        testChatVision: () => subApi.testChatVision(),
        /** 智谱一键：只填 key（模板预选，备用模型自动带上）→ 存进列表并启用 → 测试。返回值与界面都不含 key。 */
        async setupZhipuVision(rawKey) {
            kernel.guard();
            const key = String(rawKey ?? '').trim();
            const zhipu = VISION_PRESETS[0], saved = zhipuSaved();
            if (!key && !saved.key) return { ok: false, kind: 'empty', message: '请先粘贴智谱的 API Key' };
            await lines.save({ name: saved.line?.name ?? '智谱', mode: 'endpoint', url: zhipu.url, model: zhipu.model, backupModel: zhipu.backupModel, key: key || saved.key },
                { id: saved.line?.id ?? '', use: true });
            await update({ api: { modelImages: { enabled: true } } });
            const r = await ctx.vision.test();
            const message = r.ok ? '好了，TA 现在能看你发的图了'
                : r.kind === 'auth' ? 'key 好像不对，请回智谱后台重新复制一份'
                : r.kind === 'ratelimit' ? '智谱现在太挤，key 已保存，稍后再试'
                : r.kind === 'unrecognized' ? 'key 能用，但测试图没认出来；已保存，可稍后再试'
                : r.message;
            return { ok: r.ok, kind: r.kind, message };
        },
    };
}
