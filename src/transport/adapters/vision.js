import { LiveError } from '../../core/errors.js';
import { replyLimit } from '../reply-limits.js';

// 这里只填表单。点保存后才允许把照片交给用户选择的线路。
export const VISION_PRESETS = [
    { name: '智谱 GLM-4.6V-Flash（以官方当前政策为准）', url: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.6v-flash', backupModel: 'glm-4.1v-thinking-flash' },
    { name: 'Google Gemini Flash-Lite（以官方当前政策为准）', url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.1-flash-lite' },
    { name: '本机 Ollama Gemma 3 4B（以官方当前政策为准）', url: 'http://127.0.0.1:11434/v1', model: 'gemma3:4b' },
];

export function visionSettings(raw) {
    let url = '';
    try {
        const parsed = new URL(raw?.url);
        const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
        if ((parsed.protocol === 'https:' || (parsed.protocol === 'http:' && loopback))
            && !parsed.username && !parsed.password && !parsed.search && !parsed.hash) {
            url = parsed.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
        }
    } catch { /* 未填写或地址无效。 */ }
    return {
        mode: ['endpoint', 'profile'].includes(raw?.mode) ? raw.mode : 'off',
        url,
        model: String(raw?.model ?? '').trim().slice(0, 128),
        backupModel: String(raw?.backupModel ?? '').trim().slice(0, 128),
        profileId: typeof raw?.profileId === 'string' ? raw.profileId : '',
        key: String(raw?.key ?? '').trim().slice(0, 4096),
    };
}

export const withoutThinking = text => String(text ?? '')
    .replace(/<(think|thinking)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '').trim();

export function visionFailure(error) {
    if (error?.kind === 'ratelimit') return error.provider === 'bigmodel'
        ? '智谱免费模型现在太挤，稍后再试或换备用' : '识图模型现在太忙，稍后再试或换备用';
    return {
        timeout: '识图模型等太久，稍后再试或换备用',
        auth: '识图模型的密钥或访问权限有问题',
        unconfigured: '请先配置识图模型',
        disabled: '请先开启蓝图 Live',
        empty: '模型没有返回可读的描述',
        network: '连不上识图模型，请检查地址和跨域设置',
        cancelled: '识图测试已取消',
    }[error?.kind] ?? '识图接口拒绝请求，请检查模型和配置';
}

function visionResponse(res, model) {
    const usage = res?.usage;
    return {
        text: withoutThinking(res?.choices?.[0]?.message?.content ?? res?.content),
        model,
        usage: {
            input: Number.isSafeInteger(usage?.prompt_tokens) ? usage.prompt_tokens : undefined,
            output: Number.isSafeInteger(usage?.completion_tokens) ? usage.completion_tokens : undefined,
        },
    };
}

export function createVisionAdapter({ host, getSettings, fetchImpl }) {
    function target() {
        const conf = getSettings().api.vision;
        if (conf?.mode === 'endpoint' && conf.url && conf.model) return conf;
        if (conf?.mode !== 'profile' || !conf.profileId) return null;
        try {
            const svc = host.getConnectionService?.();
            const profile = svc?.getProfile?.(conf.profileId);
            return profile?.model && host.getConnectionSource?.(profile)
                ? { svc, profileId: profile.id, source: host.getConnectionSource(profile), model: profile.model, backupModel: conf.backupModel,
                    provider: /bigmodel\.cn/i.test(profile['api-url'] ?? '') ? 'bigmodel' : '' } : null;
        } catch { return null; }
    }

    return {
        resolve: target,
        provider() {
            const conf = target();
            return conf?.provider || (conf?.url && new URL(conf.url).hostname === 'open.bigmodel.cn' ? 'bigmodel' : '');
        },
        model(backup = false) {
            const conf = target();
            return backup ? conf?.backupModel : conf?.model;
        },
        async call({ messages, maxTokens, signal, backupModel = false }) {
            const conf = target();
            if (!conf) throw new LiveError('unconfigured', '未配置可用的识图模型');
            const model = backupModel ? conf.backupModel : conf.model;
            if (!model) throw new LiveError('unconfigured', '未配置备用模型');
            const provider = this.provider();
            const classify = (status, code) => {
                const kind = String(code) === '1305' || status === 429 ? 'ratelimit'
                    : [401, 403].includes(status) ? 'auth' : 'rejected';
                return Object.assign(new LiveError(kind, '识图接口拒绝请求', { status }), { provider });
            };
            try {
                if (conf.svc) {
                    const limit = maxTokens ?? replyLimit(conf.source, model);
                    const res = await conf.svc.sendRequest(conf.profileId, messages, limit, {
                        signal, stream: false, includePreset: false, includeInstruct: false, extractData: false,
                    }, backupModel ? { model } : {});
                    if (res?.error) throw classify(res.status, res.error.code);
                    return { ...visionResponse(res, model), replyLimit: limit };
                }
                const fetchFn = fetchImpl ?? host.window?.fetch?.bind(host.window) ?? globalThis.fetch;
                const res = await fetchFn(conf.url + '/chat/completions', {
                    method: 'POST', credentials: 'omit', redirect: 'error', signal,
                    headers: { 'Content-Type': 'application/json', ...(conf.key ? { Authorization: 'Bearer ' + conf.key } : {}) },
                    body: JSON.stringify({ model, messages, stream: false, max_tokens: maxTokens,
                        ...(provider === 'bigmodel' ? { thinking: { type: 'disabled' } } : {}) }),
                });
                const json = await res.json().catch(() => null);
                if (!res.ok || json?.error) throw classify(res.status, json?.error?.code);
                return { ...visionResponse(json, model), replyLimit: maxTokens };
            } catch (error) {
                signal.throwIfAborted();
                if (error instanceof LiveError) throw error;
                for (let e = error, depth = 0; e && depth < 5; e = e.cause, depth++) {
                    if (/\b(?:429|1305)\b|too many requests|访问量过大/i.test(e.message) || e.status === 429 || String(e.code) === '1305') {
                        throw classify(429, e.code);
                    }
                }
                // 上游错误可能回显地址、图片甚至 Authorization，只保留固定消息。
                throw new LiveError('network', '识图请求失败');
            }
        },
    };
}
