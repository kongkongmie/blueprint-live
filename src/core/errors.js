// 统一错误类型与归一化。S3 实测：酒馆连接配置的 401 / 500 在浏览器侧都包成
// Error("API request failed", { cause })，cause 无可靠 status，所以按 cause.message 与可选 status 嗅探；
// 主动取消 = AbortError，超时 = TimeoutError，以调用方信号为准。

export const ERROR_KINDS = ['disabled', 'unconfigured', 'cancelled', 'timeout', 'auth', 'payment', 'ratelimit', 'server', 'network', 'empty', 'storage', 'budget', 'busy', 'rejected', 'unknown_outcome', 'unknown'];

export class LiveError extends Error {
    constructor(kind, message, { cause, retryable = false, route = null, status = null, detail = '' } = {}) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = 'LiveError';
        this.kind = kind;
        this.retryable = retryable;
        this.route = route;
        this.status = status;
        this.detail = detail;
    }
}

export function makeAbortReason(name, message) {
    if (typeof DOMException === 'function') return new DOMException(message, name);
    const error = new Error(message);
    error.name = name;
    return error;
}

function chain(error) {
    const out = [];
    for (let e = error, i = 0; e && i < 6; e = e.cause, i++) out.push(e);
    return out;
}

const SUBAPI_KIND = {
    NOT_READY: 'unconfigured', EXECUTOR_DISABLED: 'unconfigured', EXECUTOR_CHANGED: 'busy', COORDINATION_FAILED: 'busy',
    LOCK_BUSY: 'busy', DUPLICATE_TASK: 'busy', BUDGET_EXCEEDED: 'budget', UPSTREAM_REJECTED: 'rejected',
    IMAGE_UNSUPPORTED: 'rejected', ABORTED: 'cancelled', UNKNOWN_OUTCOME: 'unknown_outcome', EMPTY_OUTPUT: 'empty',
};

export const SUBAPI_CODES = Object.keys(SUBAPI_KIND);

/** 蓝图 SubApiError { code, outcome, transport, detail }：按契约映射，永远不可自动重发（unknown 可能已扣费）。 */
export function normalizeSubApiError(error, { route = 'blueprint' } = {}) {
    let kind = SUBAPI_KIND[error?.code];
    if (error?.outcome === 'unknown') kind = 'unknown_outcome';
    else if (error?.outcome === 'aborted') kind = 'cancelled';
    kind ??= 'unknown';
    const message = kind === 'unknown_outcome' ? '请求可能已发出（结果未知，未自动重发）' : (error?.message || error?.detail || String(error?.code ?? '未知错误'));
    const result = new LiveError(kind, message, { cause: error, retryable: false, route, detail: [error?.code, error?.outcome, error?.transport, error?.detail].filter(Boolean).join(' / ') });
    if (Object.hasOwn(SUBAPI_KIND, error?.code)) result.code = error.code;
    if (error?.outcome === 'not_sent') result.notSent = true;
    if (kind === 'unknown_outcome') {
        const timeout = /超时|timed? ?out|timeout/i.test(error?.detail ?? '');
        result.hint = (timeout ? '模型太久没回。' : '') + '可以去主脑的「副 API 中心」看这次请求的日志，确认是不是已经回了。';
    }
    return result;
}

/** 把任意异常归一成 LiveError，保留原始 message 与 cause 链。 */
export function normalizeError(error, { signal, route = null } = {}) {
    if (error instanceof LiveError) return error;
    const items = chain(error);
    const names = items.map(e => e?.name);
    const messages = items.map(e => (typeof e === 'string' ? e : e?.message)).filter(Boolean);
    const original = [...messages].reverse().find(m => m && m !== 'API request failed') ?? messages[0] ?? String(error ?? '未知错误');
    const detail = messages.join(' <- ');
    const status = items.map(e => Number(e?.status)).find(n => Number.isFinite(n) && n > 0) ?? null;
    const make = (kind, retryable) => new LiveError(kind, original, { cause: error, retryable, route, status, detail });

    const reasonName = signal?.aborted ? signal.reason?.name : undefined;
    if (names.includes('TimeoutError') || reasonName === 'TimeoutError') return make('timeout', false);
    if (names.includes('AbortError') || signal?.aborted) return make('cancelled', false);

    const text = messages.join(' ');
    if (status === 401 || status === 403 || /unauthori[sz]ed|forbidden|invalid api key|incorrect api key|\b40[13]\b/i.test(text)) return make('auth', false);
    if (status === 429 || /rate.?limit|too many requests|\b429\b/i.test(text)) return make('ratelimit', true);
    if ((status && status >= 500) || /internal server error|bad gateway|service unavailable|gateway time-?out|\b5\d\d\b/i.test(text)) return make('server', true);
    if (/failed to fetch|network|econn|socket|offline|load failed|fetch failed|terminated/i.test(text)) return make('network', true);
    return make('unknown', false);
}
