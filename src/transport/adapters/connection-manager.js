// 适配器 ②：独立运行时直连酒馆 ConnectionManagerRequestService（S3 实测口径）。
// 必须 stream:false / includePreset:false / includeInstruct:false；签名 sendRequest(profileId, prompt, maxTokens, custom)。
// 记账在 Live 自己的设置里，不冒充蓝图预算。
import { LiveError } from '../../core/errors.js';
import { settleSentError } from '../outcome.js';
import { readReplyMetadata } from './reply-metadata.js';
import { hashText } from '../../memory/context-reader.js';
import { replyLimit } from '../reply-limits.js';
export { replyLimit } from '../reply-limits.js';

// 自动档只按模型族猜测，代理的实际能力以后续拒绝或主动测试为准。
const VISION_MODELS = {
    openai: /^(?:chatgpt-4o|gpt-(?:4o|4\.1|4\.5|[5-9]|4-(?:turbo|vision))|o[134](?:-|$))/i,
    azure_openai: /^(?:gpt-(?:4o|4\.1|[5-9])|o[134](?:-|$))/i,
    makersuite: /^(?:models\/)?(?:gemini-(?:2\.[05]|[3-9])|gemma-[34])/i,
    claude: /^claude-(?:3|(?:opus|sonnet|haiku)-4)/i,
    mistralai: /^(?:pixtral|mistral-(?:small-(?:2503|2506|latest)|medium-))/i,
    cohere: /^(?:c4ai-aya-vision|command-a-vision)/i,
    xai: /^grok-(?:4|2-vision)/i,
    deepseek: /^deepseek-(?:v4-)?flash(?:-|$)/i,
    zai: /^glm-[\w.-]*\dv(?:-|$)/i,
    siliconflow: /^qwen[\w.-]*vl/i,
};
VISION_MODELS.vertexai = VISION_MODELS.makersuite;

export function connectionSupportsImages(source, model) {
    if (!source || !model || /(?:embedding|tts|text-davinci|audio-preview|image-generation)/i.test(model)) return false;
    const leaf = model.split('/').at(-1);
    if (['custom', 'openrouter'].includes(source)) {
        return /gemini|claude|qwen[\w.-]*vl|glm-[\w.-]*\dv(?:-|$)|(?:^|[-_])vision(?:-|$)/i.test(leaf)
            || VISION_MODELS.openai.test(leaf) || VISION_MODELS.deepseek.test(leaf);
    }
    return VISION_MODELS[source]?.test?.(leaf) === true;
}

export function isImageTypeRejection(error) {
    // 蓝图副 API 中心 caps 3：线路明确不支持图片（outcome not_sent，未发出请求）。
    for (let e = error, depth = 0; e && depth < 5; e = e.cause, depth++) if (e.code === 'IMAGE_UNSUPPORTED') return true;
    let status;
    let message = '';
    for (let e = error, depth = 0; e && depth < 5; e = e.cause, depth++) {
        const reported = /(?:^(4\d\d)\b|\b(?:HTTP|status(?: code)?)[\s:=]+(4\d\d)\b)/i.exec(e.message);
        status ??= Number(e.status ?? e.statusCode) || Number(reported?.[1] ?? reported?.[2]) || undefined;
        message += ' ' + (e.message ?? '') + ' ' + (e.code ?? '');
    }
    return status >= 400 && status < 500 && ![401, 403, 429].includes(status)
        && /image_url|\bimage\b|multimodal|content.{0,30}(?:type|string|array)|(?:type|string|array).{0,30}content|图片|多模态|内容.{0,8}类型/i.test(message);
}

export function createConnectionAdapter({ getService, getProfileId, getSource, getDirectMode, readVerdict, writeVerdict } = {}) {
    const learned = new Map();
    function imageTarget() {
        try {
            const profile = getService?.()?.getProfile?.(getProfileId?.());
            const source = profile && getSource?.(profile);
            if (!source || !profile.model || !profile.id) return null;
            const config = JSON.stringify([profile.id, source, profile.model, profile['api-url'] ?? profile.url]);
            return { id: profile.id, key: 'p-' + hashText(config, config.length), source, model: profile.model,
                probe: true };
        } catch { return null; }
    }
    const sourceNow = id => { try { const profile = getService?.()?.getProfile?.(id); return profile ? getSource?.(profile) ?? '' : ''; } catch { return ''; } };
    const imageVerdict = target => learned.has(target.key) ? learned.get(target.key) : readVerdict?.(target.key);
    return {
        id: 'connection',
        // Claude 源带上强度反而会打开思考，不发。
        supportsLowReasoning() { const source = sourceNow(getProfileId?.()); return !!source && source !== 'claude'; },
        isReady() { return Boolean(getService?.() && getProfileId?.()); },
        imageTarget,
        imageVerdict,
        line() {
            try { const profile = getService?.()?.getProfile?.(getProfileId?.()); return { name: String(profile?.name ?? ''), model: String(profile?.model ?? '') }; }
            catch { return { name: '', model: '' }; }
        },
        imageRoute() {
            const target = imageTarget();
            if (!target || getDirectMode?.() === 'no') return '';
            const verdict = imageVerdict(target);
            if (getDirectMode?.() !== 'yes' && (verdict === false || (verdict !== true && !connectionSupportsImages(target.source, target.model)))) return '';
            return target.key;
        },
        async verdict(key, canSee) {
            learned.set(key, canSee);
            try { await writeVerdict?.(key, canSee); } catch { /* 落盘失败时沿用本页判定。 */ }
        },
        async call({ messages, purpose, maxTokens, signal, imageProfileId, lowReasoning } = {}) {
            const svc = getService?.();
            const profileId = imageProfileId ?? getProfileId?.();
            if (!svc || !profileId) throw new LiveError('unconfigured', '未选择酒馆连接配置', { route: 'connection' });
            const t0 = Date.now();
            const probe = purpose === 'chat-vision-test';
            // 自定义源的 reasoning_effort 会被酒馆后端按模型名丢掉，要走附加请求体。
            const effort = lowReasoning && (sourceNow(profileId) === 'custom' ? { custom_include_body: 'reasoning_effort: low' } : { reasoning_effort: 'low' });
            const profile = svc.getProfile?.(profileId);
            const limit = maxTokens ?? replyLimit(sourceNow(profileId), profile?.model);
            let res;
            try {
                res = await svc.sendRequest(profileId, messages, limit, { stream: false, signal, includePreset: false, includeInstruct: false, ...(probe ? { extractData: false } : {}) }, ...(effort ? [effort] : []));
            } catch (error) {
                if (signal?.aborted) throw error;
                throw settleSentError(error, { route: 'connection' });
            }
            return { text: String(res?.choices?.[0]?.message?.content ?? res?.content ?? ''), ...readReplyMetadata(res),
                usage: { input: res?.usage?.prompt_tokens, output: res?.usage?.completion_tokens },
                ms: Date.now() - t0, source: 'connection', raw: res, replyLimit: limit };
        },
    };
}

/** 适配器 ③（仅用户显式允许且手动发消息时）：借主 API。host.generateMain({messages,maxTokens,signal}) -> string | {text}。 */
export function createMainApiAdapter({ generateMain } = {}) {
    return {
        id: 'main',
        isReady: () => typeof generateMain === 'function',
        async call({ messages, maxTokens, signal } = {}) {
            let res;
            try { res = await generateMain({ messages, maxTokens, signal }); }
            catch (error) {
                if (signal?.aborted) throw error;
                throw settleSentError(error, { route: 'main' });
            }
            return { text: String(typeof res === 'string' ? res : res?.text ?? ''), ...readReplyMetadata(res), source: 'main', raw: res };
        },
    };
}
