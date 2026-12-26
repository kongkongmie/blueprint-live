// 排队服务的地址。默认和喵喵文生图同一个，两边才排在同一条队里。
export const DEFAULT_QUEUE = 'https://miao-image-queue.savlu329.workers.dev';

/** 收得下就交回整理好的根地址，收不下交回空串。 */
export function cleanQueueUrl(value) {
    let url;
    try { url = new URL(String(value ?? '').trim()); } catch { return ''; }
    const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !local) || url.username || url.password || url.search || url.hash) return '';
    return url.href.replace(/\/+$/, '').slice(0, 300);
}
