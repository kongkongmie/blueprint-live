// 用户发来的链接：读一次网页，把标题、简介、封面和正文节选记在那条消息的 linkCard 上，TA 回信前等它读完。
// 只读用户自己发的；TA 编的网址不去碰。同一条消息只读一次，读不到就只剩分享文案里的标题。
import { parseArticle, readPage, readShareText } from '../media/link-card.js';
import { siteInfo } from '../media/search.js';
import { safeHttpUrl } from '../media/sanitize.js';

const TIMEOUT = 10_000;

export function createLinkCards({ host, kernel, bus, getSettings }) {
    const jobs = new Map();

    /** 这条消息里有没有要读的链接。 */
    function linkOf(msg) {
        if (msg?.from !== 'me' || msg.linkCard || !kernel.isEnabled() || getSettings().share?.readLinks === false) return null;
        if (msg.kind === 'text') return readShareText(msg.text);
        const url = msg.kind === 'link' ? safeHttpUrl(msg.url) : '';
        return url ? { url, title: msg.title, said: '' } : null;
    }

    /** 读出一张卡；不写存档。总开关关掉或切走时抛出。 */
    async function read(msg, signal) {
        const link = linkOf(msg);
        if (!link) return null;
        const ctrl = new AbortController();
        const untrack = kernel.requests.track(ctrl);
        const late = new AbortController();
        const timer = kernel.timers.setTimeout(() => late.abort(), TIMEOUT);
        const stop = AbortSignal.any([ctrl.signal, signal].filter(Boolean));
        const active = AbortSignal.any([stop, late.signal]);
        let page = null;
        try {
            if (typeof host.visitUrl === 'function') page = await untilAborted(readPage(link.url, (url, options) => host.visitUrl(url, options), active), active);
        } catch { /* 打不开就只剩标题 */ }
        finally {
            kernel.timers.clearTimeout(timer);
            untrack();
        }
        stop.throwIfAborted();
        if (!page && msg.kind === 'link') return null; // 本来就是一张卡，读不到就维持原样
        const named = msg.kind === 'link' && msg.title !== new URL(link.url).hostname; // 自己起了标题就用自己的
        const title = named ? msg.title : page?.title || link.title;
        return { url: link.url, site: siteInfo(link.url).label, ...(link.said && { said: link.said }), ...page, ...(title && { title }), ...(!page && { failed: true }) };
    }

    /** 人生与私聊：读完写回那条消息。 */
    function resolve(scope, threadId, id) {
        const find = phone => phone?.threads[threadId]?.hotMessages.find(m => m.id === id);
        if (jobs.has(id)) return jobs.get(id);
        const msg = find(scope.getPhoneState());
        if (!linkOf(msg)) return null;
        const job = (async () => {
            const card = await read(msg);
            const saved = card && await scope.mutatePhone(phone => {
                const now = find(phone);
                if (now?.kind !== msg.kind || now.text !== msg.text || now.url !== msg.url || now.linkCard) return false;
                now.linkCard = card;
                return true;
            });
            if (saved) bus.emit('message:updated', { threadId, msgId: id });
        })().catch(() => {}).finally(() => jobs.delete(id));
        jobs.set(id, job);
        return job;
    }

    return {
        linkOf, read,
        async readArticle(raw, signal) {
            const url = safeHttpUrl(raw);
            kernel.guardSession();
            if (!url || signal?.aborted) return { error: '链接无效或阅读已取消' };
            if (!kernel.isEnabled()) return { error: 'Live 已关闭，无法读取网页' };
            if (typeof host.visitUrl !== 'function') return { error: '当前酒馆不支持代读网页' };
            const ctrl = new AbortController();
            const untrack = kernel.requests.track(ctrl);
            const timeout = new AbortController();
            const timer = kernel.timers.setTimeout(() => timeout.abort(), TIMEOUT);
            const active = AbortSignal.any([signal, ctrl.signal, timeout.signal].filter(Boolean));
            try {
                const html = await untilAborted(host.visitUrl(url, { signal: active, html: true }), active);
                active.throwIfAborted();
                kernel.guardSession();
                return parseArticle(html, url) ?? { error: '没读到正文，可能需要登录、验证或在原站加载' };
            } catch {
                kernel.guardSession();
                return { error: timeout.signal.aborted ? '读取超时' : !kernel.isEnabled() ? 'Live 已关闭，读取已停止' : '网页无法访问，可能被原站拦截或网络不通' };
            } finally {
                kernel.timers.clearTimeout(timer);
                untrack();
            }
        },
        /** 等这几条读完；没有链接时立刻返回。signal 断了就不等。 */
        async ready(scope, threadId, ids, signal) {
            const waiting = ids.map(id => resolve(scope, threadId, id)).filter(Boolean);
            if (waiting.length) await untilAborted(Promise.all(waiting), signal);
        },
        start(scope, threadId, ids) { for (const id of ids) resolve(scope, threadId, id); },
    };
}

function untilAborted(promise, signal) {
    if (!signal) return promise;
    return new Promise((done, fail) => {
        const stop = () => fail(signal.reason);
        if (signal.aborted) return stop();
        signal.addEventListener('abort', stop, { once: true });
        promise.then(done, fail).finally(() => signal.removeEventListener('abort', stop));
    });
}
