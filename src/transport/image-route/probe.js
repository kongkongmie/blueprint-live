import { recognizesProbe, visionProbeMessages, probeAnswer } from '../../media/vision-probe.js';
import { visionFailure } from '../adapters/vision.js';
import { AUTO_VISION_TEST_LIMIT, CHAT_VISION_TEST_LIMIT } from '../reply-limits.js';

export function createImageRoute({ kernel, getSettings, resolveRoute, readVerdict, writeVerdict, request }) {
    const pending = new Map();
    const learned = new Map();
    const options = { manual: true, purpose: 'chat-vision-test' };
    const mode = () => getSettings().api.modelImages.directMode;
    const enabled = () => kernel.isEnabled() && getSettings().api.modelImages.enabled;
    const verdict = (adapter, target) => adapter.imageVerdict ? adapter.imageVerdict(target)
        : learned.get(target.key) ?? readVerdict?.(target.key);
    async function remember(adapter, target, canSee) {
        if (adapter.verdict) return adapter.verdict(target.key, canSee);
        learned.set(target.key, canSee);
        try { await writeVerdict?.(target.key, canSee); } catch { /* 落盘失败时沿用本页判定。 */ }
    }

    async function test({ route, adapter, target, automatic = false, signal }) {
        try {
            kernel.guard();
            if (!target) return { ok: false, message: '当前回信线路无法传图，可换酒馆连接配置或配置识图助手' };
            const maxTokens = automatic ? AUTO_VISION_TEST_LIMIT : CHAT_VISION_TEST_LIMIT;
            const result = await request({ ...options, messages: visionProbeMessages(), target, signal, maxTokens, timeoutMs: 15_000 });
            const answer = probeAnswer(result.text);
            return answer && !/^(?:length|max_tokens)$/i.test(result.finishReason ?? '')
                ? finish(recognizesProbe(answer))
                : { ok: false, message: '测试回复没写完' };
        } catch (error) {
            if (error?.imageRejected) return finish(false, true);
            return { ok: false, message: visionFailure(error) };
        }

        async function finish(ok, rejected = false) {
            const current = resolveRoute(options);
            if (kernel.isEnabled() && !signal?.aborted && current.route === route
                && current.adapter?.imageTarget?.()?.key === target.key && (!automatic || enabled() && mode() === 'auto')) {
                await remember(adapter, target, ok);
            }
            return { ok, message: ok ? '聊天模型认出了红色' : rejected ? '当前线路拒绝了图片，已记为看不了'
                : '当前线路没有认出测试图的颜色，自动档会走识图助手或文字描述' };
        }
    }

    function runTest(args) {
        const key = args.target?.key;
        if (!key) return test(args);
        if (!pending.has(key)) pending.set(key, test(args).finally(() => pending.delete(key)));
        return pending.get(key);
    }

    const needsProbe = (adapter, target) => enabled() && mode() === 'auto' && target?.probe && verdict(adapter, target) == null;
    function ready(adapter, target) {
        if (!enabled() || !target || mode() === 'no') return false;
        if (mode() === 'auto') {
            const known = verdict(adapter, target);
            if (known != null) return known;
            if (needsProbe(adapter, target)) return false;
        }
        return !!adapter.imageRoute?.();
    }
    return {
        hint() {
            if (!enabled()) return '';
            const { adapter } = resolveRoute(options);
            const target = adapter?.imageTarget?.();
            if (needsProbe(adapter, target)) return 'probe';
            return ready(adapter, target) ? 'direct' : '';
        },
        test() {
            const { route, adapter } = resolveRoute(options);
            return runTest({ route, adapter, target: adapter?.imageTarget?.() });
        },
        prepare({ route, adapter, manual, purpose, signal }) {
            let target, trusted = false; // trusted：没测出结果，但中心认得这个模型能看图
            function current() {
                const now = resolveRoute({ manual, purpose });
                if (now.route !== route) return false;
                const next = now.adapter?.imageTarget?.();
                return !!target && next?.key === target.key;
            }
            const imageRouteReady = () => current() && (ready(adapter, target)
                || trusted && enabled() && mode() === 'auto' && verdict(adapter, target) == null);
            return {
                imageRouteReady,
                async ensureImageRoute() {
                    if (!enabled()) return false;
                    target = adapter.imageTarget?.();
                    if (!current()) return false;
                    if (needsProbe(adapter, target)) {
                        await runTest({ route, adapter, target, automatic: true, signal });
                        trusted = target.supported === true && verdict(adapter, target) == null; // 线路真拒图时还会退回文字
                    }
                    return imageRouteReady();
                },
            };
        },
        remember,
    };
}
