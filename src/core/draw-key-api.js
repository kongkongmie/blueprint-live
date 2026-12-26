// 生图 key 的接口：存、切、改名、删、试。key 本身放哪归 draw-key.js；这里只把关和发通知。
import { checkKey } from '../transport/adapters/novelai.js';
import { LiveError, makeAbortReason } from './errors.js';

const reject = message => { throw new LiveError('rejected', message); };

export function createDrawKeyApi({ keys, kernel, bus, pickRoute, fetchOut }) {
    return {
        async status() {
            if (!keys || !kernel.isEnabled()) return { device: false, tavern: false };
            const [device, tavern] = await Promise.all([keys.deviceKey(), keys.inTavern().catch(() => false)]);
            return { device: !!device, tavern };
        },
        /** 存着的几把：只有名字和尾巴。总开关关着不去问酒馆。 */
        async list() {
            return keys && kernel.isEnabled() ? await keys.list?.() ?? [] : [];
        },
        async save(value, { remember = true, name = '' } = {}) {
            kernel.guard();
            const key = String(value ?? '').trim().replace(/^Bearer\s+/i, '');
            if (!/^[\x21-\x7e]{20,2000}$/.test(key)) reject('这不像 NovelAI 的 key，请重新复制一遍');
            await keys.save(key, remember, String(name).trim().slice(0, 40));
            bus.emit('draw:changed', { settings: true });
        },
        async use(id) { kernel.guard(); await keys.use(String(id)); bus.emit('draw:changed', { settings: true }); },
        async rename(id, name) {
            kernel.guard();
            const next = String(name ?? '').trim().slice(0, 40);
            if (!next) reject('给它起个名字');
            await keys.rename(String(id), next);
            bus.emit('draw:changed', { settings: true });
        },
        async remove(id, { confirm = false } = {}) {
            kernel.guard();
            if (confirm !== true) reject('删 key 需要确认');
            await keys.remove(String(id));
            bus.emit('draw:changed', { settings: true });
        },
        /** 问一句现在这把能不能用，不画图、不花点数。 */
        async check() {
            kernel.guard();
            const route = await pickRoute(), controller = new AbortController(), untrack = kernel.requests.track(controller);
            const wait = kernel.timers.setTimeout(() => controller.abort(makeAbortReason('TimeoutError', '等太久了')), 20_000);
            try {
                if (route.relay) await keys.check(controller.signal);
                else await checkKey({ key: route.key, fetchImpl: fetchOut(), signal: controller.signal });
            } catch (error) {
                throw error instanceof LiveError ? error : new LiveError('network', controller.signal.aborted ? '等太久了，没测出来' : error.message);
            } finally { kernel.timers.clearTimeout(wait); untrack(); }
        },
        async forget() { kernel.guard(); await keys.forget(); bus.emit('draw:changed', { settings: true }); },
    };
}
