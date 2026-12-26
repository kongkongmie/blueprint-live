import { newId } from '../core/uuid.js';
import { LiveError } from '../core/errors.js';
import { mayHaveArrived, neverSent } from './outcome.js';
import { hashText } from '../memory/context-reader.js';
import { isImageTypeRejection } from './adapters/connection-manager.js';

export function normalizeLine(input) {
    const url = new URL(input.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new Error('请填写不含凭据、查询参数或片段的 HTTP(S) 接口地址');
    }
    const bounded = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
    return {
        name: String(input.name ?? '').slice(0, 100),
        url: url.href.replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, ''),
        key: String(input.key ?? '').trim(), model: String(input.model ?? '').trim(),
        temperature: bounded(input.temperature, 0, 2, 0.8),
        maxTokens: input.maxTokens >= 1 ? Math.round(input.maxTokens) : undefined, // 留空不限
        timeoutMs: Math.round(bounded(input.timeoutMs, 1000, 600000, 120000)),
    };
}

export async function readCompletion(response, onText) {
    if (!response.headers.get('content-type')?.includes('text/event-stream')) {
        const data = await response.json();
        const choice = data.choices?.[0];
        return { text: choice?.message?.content ?? '', finishReason: choice?.finish_reason };
    }
    let pending = '', text = '', finishReason, done = false;
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    try {
        while (!done) {
            const next = await reader.read();
            if (next.done) break;
            pending += next.value;
            const lines = pending.split('\n');
            pending = lines.pop();
            for (const line of lines) {
                if (!line.startsWith('data:')) continue;
                const data = line.slice(5).trim();
                if (data === '[DONE]') { done = true; break; }
                if (!data) continue;
                const choice = JSON.parse(data).choices?.[0];
                if (typeof choice?.delta?.content === 'string') {
                    text += choice.delta.content;
                    onText?.(text);
                }
                finishReason = choice?.finish_reason ?? finishReason;
            }
        }
        if (!done && !finishReason) throw new Error('stream interrupted');
        return { text, finishReason };
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export async function createWebLines(host) {
    const config = await host.lineStorage.get() ?? { lines: {}, selected: {} };
    let tail = Promise.resolve();
    function mutate(fn) {
        const task = tail.then(async () => {
            const draft = structuredClone(config);
            const result = fn(draft);
            await host.lineStorage.put(draft);
            Object.assign(config, draft);
            return result;
        });
        tail = task.catch(() => {});
        return task;
    }
    const safe = ({ key, ...line }) => ({ ...line, hasKey: !!key });
    async function fetchLine(line, path, body, signal) {
        if (host.storage.readOnly) throw new LiveError('storage', '当前标签页只读');
        if (host.window.navigator?.onLine === false) throw Object.assign(new LiveError('network', '没有网络，发不出消息。请联网后再试。'), { notSent: true });
        const url = line.url + path;
        const headers = { 'Content-Type': 'application/json', ...(line.key && { Authorization: 'Bearer ' + line.key }) };
        const options = { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body), signal, redirect: 'error' };
        let response;
        try {
            if (host.window.document?.querySelector('meta[name="lv-local-proxy"]')) {
                const grant = await host.fetch('./_grant', { method: 'POST', signal });
                if (!grant.ok) throw new Error('grant failed');
                const token = await grant.text();
                response = await host.fetch('./_relay', { method: 'POST', signal, redirect: 'error',
                    headers: { 'Content-Type': 'application/json', 'X-Live-Grant': token },
                    body: JSON.stringify({ url, method: options.method, key: line.key, body }) });
            } else response = await host.fetch(url, options);
        } catch (error) {
            signal?.throwIfAborted();
            const unsent = neverSent(String(error?.cause?.code ?? error?.message ?? ''));
            throw new LiveError(body && !unsent ? 'unknown_outcome' : 'network', '连接中断，请核对地址。若浏览器拦截跨域，请使用启动.cmd。');
        }
        const hints = { 401: '密钥验证失败，请更新密钥', 402: '余额不足，请检查接口账户', 403: '没有访问权限，请核对密钥和模型权限', 502: '服务未响应，请核对地址。若跨域被拦，请用启动.cmd。', 404: '找不到接口，请检查地址与模型', 429: '请求太频繁，请稍后手动重试' };
        if (!response.ok) {
            const error = new LiveError(mayHaveArrived(response.status) && body ? 'unknown_outcome' : 'rejected',
                hints[response.status] ?? '接口请求失败，请检查线路设置', { status: response.status });
            if (response.status === 400 || response.status === 415 || response.status === 422) {
                const payload = await response.json().catch(() => null);
                if (isImageTypeRejection({ status: response.status, message: payload?.error?.message })) error.code = 'IMAGE_UNSUPPORTED';
            }
            throw error;
        }
        return response;
    }
    let queue = Promise.resolve();
    const jobs = new Set();
    function resolve({ purpose, manual = true, lineId } = {}) {
        const role = ['vision', 'vision-test'].includes(purpose) ? 'vision' : manual ? 'chat' : 'background';
        const id = lineId ?? config.selected[role] ?? config.selected.chat ?? Object.keys(config.lines)[0];
        const line = config.lines[id];
        if (!line?.model || host.storage.readOnly) return null;
        const identity = JSON.stringify([id, line.url, line.model]);
        const key = 'direct:' + hashText(identity, identity.length);
        return {
            timeoutMs: line.timeoutMs,
            line: () => ({ name: line.name, model: line.model }),
            supportsLowReasoning: () => role !== 'vision',
            imageRoute: () => key,
            imageTarget: () => ({ id, key, model: line.model, probe: true }),
            call(opts) {
                const controller = new AbortController();
                jobs.add(controller);
                const signal = AbortSignal.any([opts.signal, controller.signal]);
                const task = queue.then(async () => {
                    signal.throwIfAborted();
                    const limit = opts.maxTokens ?? line.maxTokens;
                    const response = await fetchLine(line, '/chat/completions', {
                        model: line.model, messages: opts.messages, stream: true,
                        temperature: opts.temperature ?? line.temperature, max_tokens: limit,
                        ...(opts.lowReasoning && { reasoning_effort: 'low' }),
                    }, signal);
                    try { return { ...await readCompletion(response, opts.onText), replyLimit: limit }; }
                    catch {
                        signal.throwIfAborted();
                        throw new LiveError('unknown_outcome', '回复未完整接收，请确认接口状态后手动重试');
                    }
                });
                queue = task.catch(() => {});
                return task.finally(() => jobs.delete(controller));
            },
        };
    }
    return {
        resolve,
        list: () => Object.entries(config.lines).map(([id, line]) => ({ id, ...safe(line) })),
        selection: () => ({ ...config.selected }),
        save: (input, id = newId(host.window.crypto)) => mutate(draft => {
            if (!/^[\w-]{1,100}$/.test(id) || ['__proto__', 'constructor', 'prototype'].includes(id)) throw new Error('线路编号无效');
            draft.lines[id] = normalizeLine({ ...input, key: input.key ?? draft.lines[id]?.key });
            return id;
        }),
        remove: id => mutate(draft => {
            delete draft.lines[id];
            for (const role of Object.keys(draft.selected)) if (draft.selected[role] === id) delete draft.selected[role];
        }),
        select: (role, id) => mutate(draft => {
            if (id === '' && ['background', 'vision'].includes(role)) {
                delete draft.selected[role];
                return;
            }
            if (!['chat', 'background', 'vision'].includes(role) || !Object.hasOwn(draft.lines, id)) throw new Error('线路选择无效');
            draft.selected[role] = id;
        }),
        async models(id, { signal, input } = {}) {
            const saved = config.lines[id];
            const line = input ? normalizeLine(input) : saved;
            if (input && input.key == null && saved?.url === line.url) line.key = saved.key;
            if (!line) throw new Error('请先保存线路');
            const timeout = AbortSignal.timeout(line.timeoutMs);
            const response = await fetchLine(line, '/models', null, signal ? AbortSignal.any([signal, timeout]) : timeout);
            return (await response.json()).data?.map(item => item.id).filter(id => typeof id === 'string') ?? [];
        },
        stop() { for (const job of jobs) job.abort(); },
    };
}
