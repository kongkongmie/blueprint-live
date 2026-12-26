// 生图和云端排队之间：用哪个地址、拿哪把 key 的指纹去排。关着时不碰排队服务。
import { DEFAULT_QUEUE, cleanQueueUrl } from '../transport/draw-queue/address.js';
import { checkService, drawInLine, keyPrint } from '../transport/draw-queue/index.js';
import { createQueueWire } from '../transport/draw-queue/wire.js';
import { LiveError } from './errors.js';

export function createDrawLine({ host, kernel, config, fetchImpl }) {
    let wire = null;
    const line = () => wire ??= createQueueWire({ fetchImpl: (...args) => fetchImpl()(...args), visit: host.visitUrl && ((url, options) => host.visitUrl(url, options)) });
    // 自己没填就跟着喵喵文生图走，两边才在同一条队里。
    const address = () => config().queueUrl || cleanQueueUrl(host.miao?.queueUrl()) || DEFAULT_QUEUE;

    /** 酒馆代发时浏览器拿不到 key，用填 key 那会儿记下的指纹。 */
    async function print(route) {
        const keys = host.drawKey;
        if (route.key) return keyPrint(route.key);
        const kept = await keys.print?.() || host.miao?.keyHash();
        if (kept) return kept;
        const key = await keys.deviceKey();
        if (key) return keyPrint(key);
        throw new LiveError('queue', '排队要认得是哪把 key。到生图设置里把 key 再填一次就行，图没有发出去');
    }
    return {
        address,
        on: () => config().cloudQueue,
        async run({ route, ...options }) {
            return drawInLine({ ...options, wire: line(), url: address(), keyHash: await print(route), timers: kernel.timers });
        },
        async check() {
            const controller = new AbortController(), untrack = kernel.requests.track(controller);
            try { checkService(await line().ping(address(), controller.signal)); }
            catch (error) { throw error instanceof LiveError ? error : new LiveError('queue', error.message); }
            finally { untrack(); }
        },
    };
}
