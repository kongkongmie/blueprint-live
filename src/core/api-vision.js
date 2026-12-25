// 识图与发图：图片走哪条路、智谱一键配置、换了接口就丢掉旧 key。
import { VISION_PRESETS, visionSettings } from '../transport/adapters/vision.js';

/** 换了接口地址又没给新 key 时，旧 key 不能跟着发去新地址。 */
export const dropStaleKey = (next, current) => (Object.hasOwn(next, 'url') && !Object.hasOwn(next, 'key') && visionSettings(next).url !== current.url
    ? { ...next, key: '' } : next);

export function createVisionApi({ ctx, kernel, getSettings, subApi, adapters, update }) {
    return {
        imageDelivery() {
            if (!kernel.isEnabled() || !getSettings().api.modelImages.enabled) return 'text';
            if (subApi.resolveRoute({ manual: true }).adapter?.imageRoute?.()) return 'direct';
            return adapters.vision.resolve() ? 'assistant' : 'text';
        },
        retryVision: ctx.vision.retry,
        testVision: ctx.vision.test,
        testChatVision: () => subApi.testChatVision(),
        /** 简化面板：只填智谱 key（模板预选，备用模型自动带上）→ 保存并测试。key 只进扩展设置，返回值与界面都不含 key。 */
        async setupZhipuVision(rawKey) {
            kernel.guard();
            const key = String(rawKey ?? '').trim();
            const zhipu = VISION_PRESETS[0];
            if (!key && !getSettings().api.vision.key) return { ok: false, kind: 'empty', message: '请先粘贴智谱的 API Key' };
            await update({ api: { vision: { mode: 'endpoint', url: zhipu.url, model: zhipu.model, backupModel: zhipu.backupModel, ...(key && { key }) }, modelImages: { enabled: true } } });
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
