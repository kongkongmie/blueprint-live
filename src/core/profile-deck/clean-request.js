// 发一次清洗请求：主 API 或手机的线路，能取消、会超时，认得出回复是不是断在半路。
import { readReplyMetadata } from '../../transport/adapters/reply-metadata.js';
import { LiveError, makeAbortReason, normalizeError } from '../errors.js';

export const CLEAN_TIMEOUT_MS = 300_000; // 人多时输出很长
export const isCut = result => /^(length|max_tokens)$/i.test(readReplyMetadata(result).finishReason ?? '');

export function createCleanRequest({ kernel, host, subApi, getSettings }) {
    return async function callModel({ messages, apiRoute, signal }) {
        const controller = new AbortController();
        const untrack = kernel.requests.track(controller);
        const onCaller = () => controller.abort(signal.reason);
        if (signal?.aborted) controller.abort(signal.reason);
        else signal?.addEventListener?.('abort', onCaller, { once: true });
        const timeoutMs = Math.max(CLEAN_TIMEOUT_MS, getSettings().api?.requestTimeoutMs ?? 0);
        const timer = kernel.timers.setTimeout(() => controller.abort(makeAbortReason('TimeoutError', '整理资料超时了')), timeoutMs);
        const route = apiRoute === 'subapi' ? 'subapi' : 'main';
        try {
            if (controller.signal.aborted) throw controller.signal.reason ?? makeAbortReason('AbortError', '已取消');
            if (route === 'main' && typeof host.generateMain !== 'function') throw new LiveError('unconfigured', '现在没有写正文的模型可用');
            const call = route === 'main'
                ? Promise.resolve(host.generateMain({ messages, signal: controller.signal, cardClean: true }))
                : subApi.request({ messages, manual: true, purpose: 'live-clean', signal: controller.signal, timeoutMs });
            const result = await Promise.race([
                call,
                new Promise((_, reject) => {
                    const fire = () => reject(controller.signal.reason ?? makeAbortReason('AbortError', '已取消'));
                    if (controller.signal.aborted) fire(); else controller.signal.addEventListener('abort', fire, { once: true });
                }),
            ]);
            return { text: typeof result === 'string' ? result : String(result?.text ?? result?.content ?? ''), truncated: isCut(result) };
        } catch (error) {
            throw error instanceof LiveError ? error : normalizeError(error, { signal: controller.signal, route });
        } finally {
            kernel.timers.clearTimeout(timer);
            signal?.removeEventListener?.('abort', onCaller);
            untrack();
        }
    };
}
