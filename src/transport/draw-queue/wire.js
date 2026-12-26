// 和排队服务说话。浏览器直接连；连不上、又有酒馆时，改由酒馆服务器转接（服务端 /relay，喵喵文生图的约定）。
// 转接时地址会进酒馆的日志，所以许可凭据只发它的指纹。
import { sha256 } from '../../core/account.js';

const RELAY_FIELDS = ['key_hash', 'user_id', 'task_id', 'cancel_hash', 'cancel_proof', 'generation_timeout_ms', 'protocol', 'outcome', 'retry_protocol', 'attempt_no', 'attempt_id'];
const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
const fault = (message, extra) => Object.assign(new Error(message), extra);

function answer(status, data) {
    if (!plain(data)) throw fault('排队服务回的内容看不懂，看看地址对不对', { lost: true });
    if (status >= 400) {
        throw fault(typeof data.error === 'string' ? data.error.slice(0, 120) : `排队服务出错（${status}）`,
            { status, again: data.code !== 'queue-maintenance' && [429, 500, 502, 503, 504].includes(status) });
    }
    return data;
}

/** 到时间就停；调用方自己停的，照原来的原因抛出去。 */
async function within(ms, signal, work) {
    const limit = AbortSignal.timeout(ms);
    try { return await work(signal ? AbortSignal.any([signal, limit]) : limit); }
    catch (error) {
        if (signal?.aborted) throw signal.reason;
        if (error.status || error.lost) throw error;
        throw fault('连不上排队服务', { again: true, lost: true });
    }
}

export function createQueueWire({ fetchImpl, visit }) {
    const relayed = new Set(); // 这些地址要走酒馆转接

    const direct = (root, op, body, { ms, signal, last }) => within(ms, signal, async stop => {
        // 用 text/plain 发 JSON，省掉一次跨域预检。
        const res = await fetchImpl(`${root}/${op}`, { signal: stop, credentials: 'omit', referrerPolicy: 'no-referrer',
            ...(body && { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(body) }), ...(last && { keepalive: true }) });
        return answer(res.status, await res.json().catch(error => { if (stop.aborted) throw error; return null; }));
    });
    const through = (root, op, body, { ms, signal }) => within(ms, signal, async stop => {
        const url = new URL(root + (body ? '/relay' : '/' + op));
        if (body) {
            const data = Object.fromEntries(RELAY_FIELDS.filter(field => body[field] !== undefined).map(field => [field, body[field]]));
            if (body.lock_token) data.release_proof = sha256(body.lock_token + '\0release');
            url.searchParams.set('op', op);
            url.searchParams.set('data', JSON.stringify(data));
        }
        const text = await visit(url.href, { signal: stop });
        let got;
        try { got = JSON.parse(text); } catch { got = null; }
        return body ? answer(Number(got?.relay_status) || 502, got?.body) : answer(200, got);
    });

    return {
        /** 开工前看一眼服务在不在，顺便定下这次走哪条路。 */
        async ping(root, signal) {
            const ready = data => { if (data.ready !== true) throw fault('这个地址不是排队服务', { lost: true }); return data; };
            try {
                const data = ready(await direct(root, 'ping', null, { ms: visit ? 6000 : 15000, signal }));
                relayed.delete(root);
                return data;
            } catch (error) {
                if (signal?.aborted || !visit || !error.lost) throw error;
                const data = ready(await through(root, 'ping', null, { ms: 15000, signal }).catch(() => { throw error; }));
                if (data.relay !== 1) throw error;
                relayed.add(root);
                return data;
            }
        },
        post: (root, op, body, options) => (relayed.has(root) ? through : direct)(root, op, body, options),
    };
}
