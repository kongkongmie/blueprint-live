import { resolvePrompt } from '../memory/prompts.js';
import { chatImageSrc } from '../media/sanitize.js';
import { LiveError } from './errors.js';
import { visionFailure, withoutThinking } from '../transport/adapters/vision.js';
import { recognizesProbe, visionProbeMessages } from '../media/vision-probe.js';
import { VISION_TEST_LIMIT } from '../transport/reply-limits.js';

const TIMEOUT = 10_000;
const BACKOFF = 1200;
const captionText = raw => withoutThinking(raw).replace(/<Preprint>[\s\S]*?<\/Preprint>/gi, '')
    .replace(/\[LOAD:\]/ig, '').replace(/[\r\n\t]+/g, ' ')
    .replace(/[\[\]<>]/g, ch => ({ '[': '【', ']': '】', '<': '〈', '>': '〉' })[ch]).trim().slice(0, 240);

export function createVisionCaption(ctx, adapter) {
    const { host, kernel, getSettings, store, bus, clock, subApi } = ctx;
    const byHash = new Map();
    const byMessage = new Map();
    const getMessage = (threadId, id) => store.getPhoneState().threads[threadId]?.hotMessages.find(m => m.id === id && m.deliveryState !== 'refused');
    const hasVisionLine = () => {
        if (!host.lines) return !!adapter.resolve();
        const id = host.lines.selection().vision;
        const vision = id && host.lines.resolve({ purpose: 'vision', lineId: id });
        return !!vision && host.lines.resolve()?.imageTarget?.()?.id !== id;
    };
    const enabled = () => kernel.isEnabled() && getSettings().api.modelImages.enabled && hasVisionLine();

    async function requestCaption(messages, signal, stillCurrent) {
        const send = backupModel => subApi.request({ messages, purpose: 'vision', timeoutMs: host.lines ? undefined : TIMEOUT, signal, backupModel });
        const retryable = e => !host.lines && ['ratelimit', 'timeout'].includes(e?.kind);
        const backup = adapter.model(true) && adapter.model(true) !== adapter.model();
        try { return await send(false); }
        catch (error) { if (!retryable(error) || !stillCurrent()) throw error; }
        if (backup) {
            try { return await send(true); }
            catch (error) { if (!retryable(error) || !stillCurrent()) throw error; }
        }
        await new Promise((resolve, reject) => {
            signal.throwIfAborted();
            const timer = kernel.timers.setTimeout(() => {
                signal.removeEventListener('abort', abort);
                resolve();
            }, BACKOFF);
            function abort() {
                kernel.timers.clearTimeout(timer);
                reject(signal.reason);
            }
            signal.addEventListener('abort', abort, { once: true });
        });
        if (!stillCurrent()) throw new LiveError('cancelled', '识图已取消');
        return send(!!backup);
    }

    /** 看一张站内图：结果交给 save(vision, hash) 写到该写的地方；中途失效则不写。 */
    async function read(src, { signal: caller, current = () => true, save }) {
        kernel.guard();
        const chatId = host.getChatId?.();
        const conf = JSON.stringify(getSettings().api.vision);
        const keys = [getSettings().api.vision.key].filter(Boolean);
        const scrub = value => keys.reduce((text, key) => String(text).replaceAll(key, '••••'), String(value ?? ''));
        const ctrl = new AbortController();
        const untrack = kernel.requests.track(ctrl);
        const signal = caller ? AbortSignal.any([ctrl.signal, caller]) : ctrl.signal;
        const stillCurrent = () => !signal.aborted && enabled() && JSON.stringify(getSettings().api.vision) === conf && host.getChatId?.() === chatId && current();
        let vision;
        let hash;
        let job;
        try {
            const image = await host.readModelImage(src, getSettings().api.modelImages.maxKiB * 1024, signal, { hash: true });
            if (!stillCurrent()) return false;
            hash = /^[a-f0-9]{64}$/.test(image.hash) ? image.hash : null;
            const cache = hash && getSettings().visionCache?.[hash];
            if (cache?.caption) vision = cache;
            else {
                job = hash && byHash.get(hash);
                if (!job) {
                    const promise = (async () => {
                        const messages = buildVisionMessages(getSettings(), image.url);
                        const result = await requestCaption(messages, signal, stillCurrent);
                        const caption = captionText(scrub(result.text));
                        if (!caption) throw new LiveError('empty', '识图结果为空');
                        return { caption, model: scrub(result.model).slice(0, 128), at: clock.now() };
                    })();
                    job = { promise, users: 0 };
                    if (hash) byHash.set(hash, job);
                }
                job.users++;
                vision = await job.promise;
            }
        } catch {
            vision = { failed: true, at: clock.now() };
        } finally {
            untrack();
        }

        try {
            if (!stillCurrent()) return false;
            await save(vision, hash, stillCurrent);
            return !!vision.caption;
        } catch {
            return false;
        } finally {
            if (hash && job && --job.users === 0) byHash.delete(hash);
        }
    }

    async function recognize(threadId, id, signal) {
        kernel.guard();
        const msg = getMessage(threadId, id);
        const src = msg?.from === 'me' && msg.kind === 'image' && chatImageSrc(msg.src, host.capabilities?.localMedia);
        if (!enabled() || !src || msg.vision?.caption) return !!msg?.vision?.caption;
        const current = () => getMessage(threadId, id)?.kind === 'image' && getMessage(threadId, id)?.src === src;
        return read(src, { signal, current, async save(vision, hash, stillCurrent) {
            const changed = await store.mutatePhone((p, settings) => {
                if (!stillCurrent()) return false;
                const target = p.threads[threadId]?.hotMessages.find(m => m.id === id && m.deliveryState !== 'refused');
                if (target?.kind !== 'image' || target.src !== src || target.vision?.caption) return false;
                target.vision = vision;
                if (hash && vision.caption) {
                    const cache = settings.visionCache ??= {};
                    cache[hash] = vision;
                }
                return true;
            });
            if (changed) bus.emit('message:updated', { threadId, msgId: id });
        } });
    }

    function describe(threadId, id, signal) {
        const key = threadId + '/' + id;
        const pending = byMessage.get(key);
        if (pending) return pending;
        const job = recognize(threadId, id, signal).finally(() => byMessage.delete(key));
        byMessage.set(key, job);
        return job;
    }

    return {
        enabled,
        read,
        describe,
        async test() {
            try {
                kernel.guard();
                if (!hasVisionLine()) throw new LiveError('unconfigured', '未配置识图模型');
                const result = await subApi.request({ messages: visionProbeMessages(), purpose: 'vision-test', timeoutMs: TIMEOUT, maxTokens: VISION_TEST_LIMIT });
                const ok = recognizesProbe(result.text);
                return { ok, kind: ok ? 'ok' : 'unrecognized', message: ok ? '识图模型认出了红色' : '模型有回复，但没有认出测试图的颜色' };
            } catch (error) { return { ok: false, kind: error?.kind ?? 'error', message: visionFailure(error) }; }
        },
        async retry(threadId, id) {
            kernel.guard();
            if (!enabled()) throw new LiveError('unconfigured', '请先在设置里配置识图模型，并打开「发图给模型看」');
            if (ctx.floorGate?.(threadId)) return ctx.floor.api.retryVision(threadId, id);
            if (!getMessage(threadId, id)?.vision?.failed) return false;
            return describe(threadId, id);
        },
    };
}

export function buildVisionMessages(settings, url) {
    const task = resolvePrompt('vision_caption', settings).text;
    return [{ role: 'user', content: [
        { type: 'text', text: task.includes('[LOAD:]') ? task : task + '\n[LOAD:]' },
        { type: 'image_url', image_url: { url } },
    ] }];
}
