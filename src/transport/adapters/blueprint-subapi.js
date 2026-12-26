// 薄适配器 ①：蓝图主脑副 API 内核（《副API契约 v1》，2026-12-14）。
// - 只经扩展桥 window.__BP_HOST__.get('subapi', 1) 的 services.subapi，不直接摸 window.BlueprintSubApi。
// - 桥 caps.subapi >= 2 才带 purpose / priority；否则按旧调用（不带）。
// - Live 自带头尾，只关闭重复拼接。输入包裹默认交给副 API 中心按模型和开关判断。
// - 错误按 SubApiError { code, outcome } 映射；outcome 'unknown' = 可能已扣费，绝不自动重发。
// - 内核同用途在途上限 1：超出自动排队（signal 可取消）。进度事件 window 'blueprint-subapi-request' 在请求期间监听。
import { LiveError, normalizeSubApiError } from '../../core/errors.js';
import { blueprintLine } from '../line-info.js';
import { readReplyMetadata } from './reply-metadata.js';

export const PROGRESS_EVENT = 'blueprint-subapi-request';
/** 副 API 中心登记过的 Live 用途；没登记的会被中心拒绝「未登记的用途」。 */
export const BRIDGE_PURPOSES = new Set(['live-chat', 'live-bg']);

export function createBlueprintAdapter({ getBridge, win = globalThis, onProgress = () => {}, getFollowAntiReview = () => true, getDirectMode = () => 'auto', readVerdict, writeVerdict } = {}) {
    const service = () => { try { return getBridge?.()?.get?.('subapi', 1) ?? null; } catch { return null; } };
    const caps = () => Number(getBridge?.()?.caps?.subapi ?? 1);
    const learned = new Map();
    /** caps >= 3 才有 imageSupport()；旧桥一律视为不传图。 */
    function imageTarget() {
        try {
            if (caps() < 3) return null;
            const info = getBridge?.()?.get?.('subapi', 3)?.imageSupport?.();
            if (!info || info.ok === false) return null;
            if (info.ok === true && !(Array.isArray(info.formats) && info.formats.includes('data'))) return null;
            if (info.ok !== true && info.ok !== null) return null;
            const route = String(info.route ?? ''), model = String(info.model ?? '');
            if (!route || !model) return null;
            return { id: null, key: `blueprint:${route}:${model}`, source: 'blueprint', model, supported: info.ok === true, probe: true };
        } catch { return null; }
    }

    const imageVerdict = ({ key }) => learned.has(key) ? learned.get(key) : readVerdict?.(key);
    return {
        id: 'blueprint',
        isReady() { try { return Boolean(service()?.isReady?.()); } catch { return false; } },
        supportsLowReasoning: () => true,
        /** 契约协商结果：2 = 带用途 / 排队 / 进度事件。 */
        capsLevel: caps,
        imageTarget,
        imageVerdict,
        line: () => blueprintLine(win, imageTarget()),
        /** 稳定线路指纹；不能直传图时返回空串。ok=null（未知模型）按用户「聊天模型能直接看图吗」：自动 = 不能（除非测过 / 学到能），能 = 允许。 */
        imageRoute() {
            const target = imageTarget();
            const mode = getDirectMode?.();
            if (!target || mode === 'no') return '';
            if (mode === 'yes') return target.key;
            const verdict = imageVerdict(target);
            if (verdict === false) return '';
            if (target.supported || verdict === true) return target.key;
            return '';
        },
        async verdict(key, canSee) {
            learned.set(key, canSee);
            try { await writeVerdict?.(key, canSee); } catch { /* 落盘失败时沿用本页判定。 */ }
        },
        async call({ messages, maxTokens, temperature, signal, purpose = 'live-chat', priority, lowReasoning } = {}) {
            const svc = service();
            if (!svc?.isReady?.()) throw new LiveError('unconfigured', '主脑里的模型还没准备好', { route: 'blueprint' });
            const level = caps();
            const antiReview = !!getFollowAntiReview?.();
            const options = { messages, signal, skipWrap: !antiReview, wrapHeadTail: false };
            if (maxTokens != null) options.maxTokens = maxTokens;
            if (temperature != null) options.temperature = temperature;
            // 旧内核不认识这一项，会直接忽略。
            if (lowReasoning) options.reasoningEffort = 'low';
            // 桥只登记了 Live 聊天和后台两种用途。其余（手动清洗 / 动态刷新 / 查手机）都是用户手点的，走交互队列，用任务名区分日志。
            const bridgePurpose = BRIDGE_PURPOSES.has(purpose) ? purpose : 'live-chat';
            if (level >= 2) {
                options.purpose = bridgePurpose;
                if (bridgePurpose !== purpose) options.taskId = purpose;
                if (priority) options.priority = priority;
            }

            const listener = event => { if (event?.detail?.purpose === bridgePurpose) onProgress({ ...event.detail, purpose, route: 'blueprint' }); };
            win.addEventListener?.(PROGRESS_EVENT, listener);
            try {
                const result = await svc.call(options);
                return { text: String(result?.text ?? ''), ...readReplyMetadata(result), model: result?.model, source: result?.source, ms: result?.ms, purpose: result?.purpose ?? (level >= 2 ? purpose : undefined), raw: result };
            } catch (error) {
                if (error instanceof LiveError) throw error;
                if (error?.code || error?.outcome) throw normalizeSubApiError(error);
                // 扩展桥自己抛的无码错误
                const msg = String(error?.message ?? '');
                if (/请勿重发|已切换/.test(msg)) throw new LiveError('unknown_outcome', '请求可能已发出（蓝图已切换，结果被丢弃，未自动重发）', { cause: error, route: 'blueprint' });
                if (/未就绪|失效/.test(msg)) throw new LiveError('unconfigured', msg, { cause: error, route: 'blueprint' });
                throw error;
            } finally {
                win.removeEventListener?.(PROGRESS_EVENT, listener);
            }
        },
    };
}
