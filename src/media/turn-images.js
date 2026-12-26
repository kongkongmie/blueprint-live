// 一轮私聊里的图片怎么交给模型：线路能看图就随请求带上，看不了就请识图助手转述，都没有才只发文字。角色和主脑共用。
import { attachModelImages, loadModelImages } from './model-image.js';

/**
 * build()              -> 按当前可见内容拼好的一份 { messages, transcriptMessage, imageCandidates, meta }，等图期间可能重拼
 * include(prompt, signal) -> 记下「这几条已随请求发出」
 * alive()              -> 存档还是发起时那一份吗
 * captioned(ids)       -> 这些消息里有几张已经有转述
 */
export function turnImages({ ctx, threadId, build, include, alive, captioned, onTokens = () => {} }) {
    const { host, getSettings, vision } = ctx;
    return ({ signal, ensureImageRoute, imageRouteReady } = {}) => {
        const initial = build();
        if (!initial.imageCandidates.length) {
            Promise.resolve(include(initial, signal)).catch(() => {}); // 没有图时只是记已读，不挡发信
            return initial.messages;
        }
        const settings = getSettings().api.modelImages;
        const describe = (prompt, active) => Promise.all(prompt.imageCandidates.slice(0, settings.maxCount)
            .map(msg => vision.describe(threadId, msg.id, active)));
        return (async () => {
            const supported = settings.enabled && await ensureImageRoute();
            const loaded = supported ? await loadModelImages(initial.imageCandidates, settings, host.readModelImage?.bind(host), signal) : null;
            const captioning = !supported && vision.enabled();
            if (captioning) await describe(initial, signal);
            // 等待读图期间可能发生撤回，重新按当前可见内容组装。
            signal?.throwIfAborted();
            const prompt = loaded || captioning ? build() : initial;
            await include(prompt, signal);
            signal?.throwIfAborted();
            if (!alive()) throw new Error('存档已切换');
            if (!prompt.imageCandidates.length || !settings.enabled || !getSettings().api.modelImages.enabled) return prompt.messages;
            if (!loaded || !imageRouteReady?.()) {
                const captions = prompt.imageCandidates.filter(m => m.vision?.caption).length;
                return { messages: prompt.messages, imageStats: { unsupported: prompt.imageCandidates.length - captions, captions } };
            }
            const room = prompt.meta.hardCapped ? Math.max(0, prompt.meta.budget - prompt.meta.bodyTokens) : Infinity;
            const result = attachModelImages(prompt, prompt.imageCandidates, loaded, room);
            onTokens(result.imageStats);
            return {
                ...result, plainMessages: prompt.messages,
                async onImageRejected(active) {
                    if (vision.enabled()) await describe(prompt, active);
                    active.throwIfAborted();
                    const fallback = build();
                    return { messages: fallback.messages, imageStats: { captions: captioned(new Set(prompt.imageCandidates.map(msg => msg.id))) } };
                },
            };
        })();
    };
}
