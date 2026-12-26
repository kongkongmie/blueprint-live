// 请求没拿到答复时，对方到底收没收到：网页线路和酒馆连接配置共用这一套。
// 拿不准就算「结果未知」：可能已经收下并扣费，不自动重发，等用户自己点。
import { LiveError, normalizeError } from '../core/errors.js';

const NEVER_SENT = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|getaddrinfo|ERR_CONNECTION_REFUSED|ERR_NAME_NOT_RESOLVED/i;
const REFUSED = /service unavailable|too many requests|rate.?limit|\b(?:429|503)\b/i;
const CUT_OFF = /terminated|socket|ECONNRESET|EPIPE|ETIMEDOUT|ECONNABORTED|hang ?up|premature|timed? ?out|time-?out|failed to fetch|fetch failed|load failed|network|bad gateway|internal server error|\b5\d\d\b/i;

export const UNKNOWN_MESSAGE = '请求可能已发出（结果未知，未自动重发）。确认没回再手动重试';

export const neverSent = text => NEVER_SENT.test(text);
/** 服务端错误里只有 503 是明说没接这一单。 */
export const mayHaveArrived = status => status >= 500 && status !== 503;

/** 'not_sent' 没发出去 | 'refused' 对方明说没接 | 'unknown' 可能收下了 | null 别的错（鉴权、参数等） */
export function outcomeOf({ status = null, text = '' }) {
    if (neverSent(text)) return 'not_sent';
    if (status === 429 || status === 503) return 'refused';
    if (status >= 400 && status < 500 && status !== 408) return null;
    if (mayHaveArrived(status) || status === 408) return 'unknown';
    if (REFUSED.test(text)) return 'refused';
    return CUT_OFF.test(text) ? 'unknown' : null;
}

/** 把已经交给酒馆去发的请求抛出的错，按上面的结论归类。认不出的原样交回。 */
export function settleSentError(error, { route }) {
    if (error instanceof LiveError) return error;
    const plain = normalizeError(error, { route });
    const outcome = outcomeOf({ status: plain.status, text: plain.detail || plain.message });
    if (outcome === null) return error;
    const make = (kind, message, retryable) => new LiveError(kind, message, { cause: error, retryable, route, status: plain.status, detail: plain.detail });
    if (outcome === 'unknown') return make('unknown_outcome', UNKNOWN_MESSAGE, false);
    if (outcome === 'not_sent') return Object.assign(make('network', plain.message, true), { notSent: true });
    return make(plain.status === 429 || plain.kind === 'ratelimit' ? 'ratelimit' : 'server', plain.message, true);
}
