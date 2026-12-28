// 副 API 路由器：按「明确选择且就绪」的线路发请求，不另存密钥、不隐式切主 API。
//   ① preferBlueprintSubApi 且桥里蓝图副 API 就绪 -> 'blueprint'（经薄适配器，带 purpose/signal/priority）
//   ② 否则选了酒馆连接配置且服务可用 -> 'connection'（Live 直连）
//   ③ 否则 allowMainApiFallback 且本次是用户手动发的 -> 'main'（status 里标 costWarning）
//   ④ 都没有 -> 'none'：任何请求抛 unconfigured，后台调度锁死
import { LiveError, makeAbortReason, normalizeError } from '../core/errors.js';
import { isThinkingOnly, THINKING_ONLY_MESSAGE } from '../memory/line-protocol.js';
import { messageTokens } from '../memory/request.js';
import { readReplyMetadata } from './adapters/reply-metadata.js';
import { isImageTypeRejection } from './adapters/connection-manager.js';
import { UNKNOWN_MESSAGE } from './outcome.js';
import { visionFailure } from './adapters/vision.js';
import { missedImages, sightOf } from './line-info.js';
import { createImageRoute } from './image-route/probe.js';

const RECENT_MAX = 12;
// 蓝图内核出队后另有 120 秒时限，给同用途排队留出余量。
const BLUEPRINT_TIMEOUT_MS = 300_000;

/** 超时时给出可定位的原因提示（纯启发式，帮用户判断该调哪里）。 */
export function timeoutHint({ route, lastRole, timeoutMs, chars, canDirect }) {
    const tips = [];
    if (route === 'blueprint') {
        if (lastRole === 'assistant') tips.push('提示词末尾带 assistant 预填（如 [LOAD:]），部分反代 / Claude 端点遇到会一直不结束，可先在蓝图关掉破甲预填或改走酒馆连接配置');
        tips.push('主脑同一种请求一次只跑一个，前一个没完会排队');
    }
    if (chars > 24000) tips.push(`本次发送约 ${chars} 字，偏大，可在提示词预览里减负`);
    if (canDirect && route !== 'connection') tips.push('可在设置里打开「强制走酒馆连接配置」对比测试');
    tips.push(`也可在设置把请求超时从 ${Math.round(timeoutMs / 1000)} 秒调大`);
    return tips.join('；');
}

export function createSubApi({ kernel, getSettings, adapters, readVerdict, writeVerdict, onUsage = () => {}, onSent = () => {}, defaultTimeoutMs = 300_000 }) {
    const timeoutFor = route => getSettings().api.requestTimeoutMs ?? (route === 'blueprint' ? BLUEPRINT_TIMEOUT_MS : defaultTimeoutMs);
    function resolveRoute({ manual = false, purpose, lineId } = {}) {
        if (adapters.direct) {
            const adapter = adapters.direct.resolve({ manual, purpose, lineId });
            return { route: adapter ? 'direct' : 'none', adapter };
        }
        const s = getSettings().api;
        const forceConn = s.forceConnection && s.connectionProfileId && adapters.connection?.isReady();
        if (!forceConn && s.preferBlueprintSubApi && adapters.blueprint?.isReady()) return { route: 'blueprint', adapter: adapters.blueprint };
        if (s.connectionProfileId && adapters.connection?.isReady()) return { route: 'connection', adapter: adapters.connection };
        if (manual && s.allowMainApiFallback && adapters.main?.isReady()) return { route: 'main', adapter: adapters.main, costWarning: true };
        return { route: 'none', adapter: null };
    }

    // 近期请求诊断：只留元数据（线路/耗时/结果/条数/字数），不存密钥与正文。
    const recent = [];
    let inspectionEpoch = 0;
    const record = entry => { recent.push(entry); if (recent.length > RECENT_MAX) recent.shift(); };

    const images = createImageRoute({ kernel, getSettings, resolveRoute, readVerdict, writeVerdict, request: opts => api.request(opts) });
    /** 有没有另一条线路能替聊天模型看图。独立版要和聊天线路不是同一条才算。 */
    const hasAssistant = () => adapters.direct
        ? ![undefined, resolveRoute().adapter?.imageTarget?.()?.key].includes(resolveRoute({ purpose: 'vision' }).adapter?.imageTarget?.()?.key)
        : !!adapters.vision?.resolve?.();
    const api = {
        resolveRoute,
        getDiagnostics: () => recent.map(e => ({ ...e })),
        clearDiagnostics: () => { recent.length = 0; inspectionEpoch++; },
        imageDelivery: images.hint,
        testChatVision: images.test,
        status({ manual = true } = {}) {
            const r = resolveRoute({ manual });
            return {
                configured: r.route !== 'none', route: r.route, line: r.adapter?.line?.() ?? { name: '', model: '' },
                sight: sightOf({ enabled: getSettings().api.modelImages?.enabled, hint: images.hint(), assistant: hasAssistant() }), costWarning: !!r.costWarning,
                timeoutMs: r.adapter?.timeoutMs ?? timeoutFor(r.route),
                blueprintCaps: adapters.blueprint?.isReady() ? adapters.blueprint.capsLevel() : 0,
                backgroundAllowed: !!adapters.direct?.resolve({ manual: false }) || r.route === 'blueprint' || r.route === 'connection',
            };
        },

        /**
         * request({ messages, maxTokens, signal, purpose='live-chat', priority, manual=true, timeoutMs, temperature })
         * -> { text, route, ms, ... }；失败一律抛 LiveError（kind 见 core/errors.js）。
         */
        async request(opts) {
            kernel.guard();
            const { temperature, signal, purpose = 'live-chat', priority, manual = true } = opts;
            const isVision = purpose === 'vision' || purpose === 'vision-test';
            const { route, adapter } = isVision && !adapters.direct
                ? { route: 'vision', adapter: adapters.vision }
                : resolveRoute({ manual, purpose, lineId: opts.lineId });
            const line = adapter?.line?.() ?? { name: '', model: '' };
            const timeoutMs = opts.timeoutMs ?? adapter?.timeoutMs ?? timeoutFor(route);
            const { maxTokens } = opts;

            const t0 = Date.now();
            const inspect = getSettings().developerMode === true, epoch = inspectionEpoch;
            const entry = { at: t0, purpose, route, msgCount: 0, chars: 0, maxTokens: maxTokens ?? null, lastRole: '', timeoutMs, ok: false, kind: '', ms: 0, message: '', finishReason: undefined, reasoningChars: undefined, textChars: undefined };
            function measure(messages) {
                entry.msgCount = messages?.length ?? 0;
                entry.lastRole = messages?.at(-1)?.role ?? '';
                entry.chars = (messages ?? []).reduce((n, m) => n + (Array.isArray(m.content)
                    ? m.content.reduce((chars, part) => chars + (part.type === 'text' ? part.text.length : 0), 0)
                    : String(m.content ?? '').length), 0);
            }
            measure(opts.messages);
            const settings = getSettings().api;
            const diagnoseModel = (model) => {
                const secret = settings.vision?.key;
                const value = typeof model === 'string' ? model.slice(0, 128) : '';
                if (value) entry.model = secret && String(model).includes(secret) ? '••••' : value;
            };
            if (isVision) diagnoseModel(adapter?.model?.(opts.backupModel));
            else diagnoseModel(opts.target?.model ?? line.model);
            if (route === 'blueprint') entry.followWrap = settings.followAntiReview;
            if (!adapter) {
                entry.kind = 'unconfigured';
                entry.message = adapters.direct ? '还没接模型，先去接一个' : settings.preferBlueprintSubApi ? '主脑里的模型还没配好，去「副 API 中心」看看' : '请先选择可用的酒馆连接配置';
                record(entry);
                throw Object.assign(new LiveError(entry.kind, entry.message, { route }), { notSent: true });
            }
            // 原生思考关不掉的模型，至少把强度压到低。识图与主 API 不动，线路不支持的由适配器自己说。
            const lowReasoning = settings.lowReasoning !== false && !isVision && purpose !== 'chat-vision-test' && adapter.supportsLowReasoning?.() === true;
            if (lowReasoning) entry.lowReasoning = true;
            let sent = null, answered = null; // 记账：发出去的那份和回来的那份
            const controller = new AbortController();
            const untrack = kernel.requests.track(controller);
            const onCaller = () => controller.abort(signal.reason);
            if (signal?.aborted) controller.abort(signal.reason);
            else signal?.addEventListener?.('abort', onCaller, { once: true });
            try {
                controller.signal.throwIfAborted();
                const aborted = new Promise((_, reject) => {
                    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
                });
                async function dispatch(messages, imageProfileId) {
                    controller.signal.throwIfAborted();
                    sent = messages;
                    const timer = kernel.timers.setTimeout(() => controller.abort(makeAbortReason('TimeoutError', `请求超时（${timeoutMs}ms）`)), timeoutMs);
                    try {
                        return await Promise.race([
                            adapter.call({ messages, maxTokens, temperature, signal: controller.signal, purpose, priority, ...(lowReasoning && { lowReasoning }),
                                backupModel: opts.backupModel, imageProfileId, onText: opts.onText }),
                            aborted,
                        ]);
                    } finally { kernel.timers.clearTimeout(timer); }
                }
                const imageRoute = images.prepare({ route, adapter, manual, purpose, signal: controller.signal });
                const prepared = opts.prepareMessages?.({
                    signal: controller.signal,
                    ...imageRoute,
                }) ?? opts.messages;
                const payload = prepared?.then ? await Promise.race([prepared, aborted]) : prepared;
                controller.signal.throwIfAborted();
                let messages = payload?.messages ?? payload;
                if (payload?.imageStats) entry.imageStats = { ...payload.imageStats };
                if (entry.imageStats?.count && !imageRoute.imageRouteReady()) {
                    messages = payload.plainMessages;
                    const { count, failed, skipped } = entry.imageStats;
                    entry.imageStats = { unsupported: count + failed + skipped };
                }
                measure(messages);
                const target = opts.target ?? (entry.imageStats?.count ? adapter.imageTarget?.() : null);
                if (target && adapter.imageTarget?.()?.key !== target.key) throw new LiveError('cancelled', '连接配置已切换');
                let result;
                try { result = await dispatch(messages, target?.id); }
                catch (error) {
                    if (!target || !isImageTypeRejection(error) || controller.signal.aborted) throw error;
                    if (purpose === 'chat-vision-test') {
                        throw Object.assign(new LiveError('rejected', '当前回信线路拒绝图片'), { imageRejected: true });
                    }
                    await images.remember(adapter, target, false);
                    const fallback = await Promise.race([payload.onImageRejected(controller.signal), aborted]);
                    entry.imageStats = { rejected: entry.imageStats.count, ...fallback.imageStats };
                    measure(fallback.messages);
                    if (adapter.imageTarget?.()?.key !== target.key) throw new LiveError('cancelled', '连接配置已切换');
                    result = await dispatch(fallback.messages, target.id);
                }
                answered = result;
                Object.assign(entry, readReplyMetadata(result), { textChars: result.text?.length, maxTokens: result.replyLimit ?? entry.maxTokens });
                if (isVision) diagnoseModel(result.model);
                if (isVision || opts.target) {
                    if (Number.isSafeInteger(result.usage?.input) && result.usage.input >= 0) entry.inputTokens = result.usage.input;
                    if (Number.isSafeInteger(result.usage?.output) && result.usage.output >= 0) entry.outputTokens = result.usage.output;
                }
                const emptyTruncation = (purpose === 'live-clean' || purpose === 'peek') && /^(length|max_tokens)$/i.test(entry.finishReason ?? '');
                if ((!result.text?.trim() && !emptyTruncation && !opts.allowEmpty) || (purpose === 'live-chat' && isThinkingOnly(result.text))) {
                    if (result.text?.trim()) entry.message = THINKING_ONLY_MESSAGE;
                    throw new LiveError('empty', '模型返回为空', { route });
                }
                Object.assign(entry, { ok: true, ms: Date.now() - t0, kind: 'ok' });
                if (settings.modelImages?.enabled && missedImages(entry.imageStats)) kernel.bus?.emit?.('image:missed', { purpose });
                return { ...result, route };
            } catch (error) {
                const out = error instanceof LiveError ? Object.assign(error, { route: error.route ?? route }) : normalizeError(error, { signal: controller.signal, route });
                // 交给酒馆去发以后等到超时：对方可能还在写，也可能已经扣了费。
                if (out.kind === 'timeout' && sent && (route === 'connection' || route === 'main')) out.message = UNKNOWN_MESSAGE; // 类别仍是超时：本来就不自动重发
                if (!sent) out.notSent = true; // 一次都没发出去：后台预算要退回
                if (out.kind === 'timeout') out.hint = timeoutHint({ route, lastRole: entry.lastRole, timeoutMs, chars: entry.chars, canDirect: !!(getSettings().api?.connectionProfileId && adapters.connection?.isReady()) });
                // 只记可识别的错误类别，避免把上游原文、地址或凭据写进诊断。
                const status = out.status;
                let reason = isVision ? visionFailure(out) : status >= 400 && status < 600 ? `HTTP ${status}` : (out.code ?? '');
                if (out.kind === 'empty') {
                    const upstream = out.cause ?? error;
                    const metadata = readReplyMetadata(upstream);
                    entry.finishReason ??= metadata.finishReason;
                    entry.reasoningChars ??= metadata.reasoningChars;
                    if (Number.isSafeInteger(upstream?.textChars) && upstream.textChars >= 0) entry.textChars ??= upstream.textChars;
                    reason = entry.message || (entry.reasoningChars > 0 ? '只有推理内容'
                        : entry.textChars === 0 && entry.reasoningChars === 0 ? '上游空内容' : '模型返回为空');
                    out.message = reason;
                }
                const effortRejected = lowReasoning && [400, 422].includes(status);
                if (effortRejected) out.hint = '线路可能不认识思考强度参数，可在设置里关掉「原生思考压到低」再试';
                if (out.kind === 'unknown_outcome' || effortRejected) entry.hint = out.hint;
                Object.assign(entry, { ms: Date.now() - t0, kind: out.kind, message: reason });
                throw out;
            } finally {
                if (epoch === inspectionEpoch) record(entry);
                if (sent) {
                    const { input, output } = answered?.usage ?? {}, exact = input > 0;
                    const texts = sent.map(m => ({ content: Array.isArray(m.content) ? m.content.map(part => part.text ?? '').join('') : m.content ?? '' }));
                    const spent = { purpose, exact, input: exact ? input : messageTokens(texts), output: output > 0 ? output : messageTokens([{ content: answered?.text ?? '' }]) };
                    onUsage(spent);
                    if (inspect && epoch === inspectionEpoch && getSettings().developerMode === true) onSent({ ...spent, at: t0, ms: entry.ms, route, line: { name: line.name, model: entry.model ?? '' }, ok: entry.ok, kind: entry.kind, message: entry.message, finishReason: entry.finishReason, messages: sent, reply: answered?.text });
                }
                signal?.removeEventListener?.('abort', onCaller);
                untrack();
            }
        },
    };
    return api;
}
