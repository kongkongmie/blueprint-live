// 每日卡片共用的「写一次」：同一件事不重复请求，失败记下来等用户点，关开关就停。
import { LiveError } from '../errors.js';

export const CONFIGURE = '这里要先接好模型，去设置里接一下';

export function createJobs({ kernel, host, subApi }, changed) {
    const running = new Map(); // key → { controller, done }
    const failed = new Map();  // key → { kind, message }
    return {
        ready: () => kernel.isEnabled() && !host.storage?.readOnly && subApi.status({ manual: false }).configured,
        state: key => ({ busy: running.has(key), error: failed.get(key) ?? null }),
        /** work({ signal, ask }) 自己落盘；ask(messages) 发请求拿回文字。 */
        run(key, work) {
            if (running.has(key)) return running.get(key).done;
            try {
                kernel.guard();
                if (host.storage?.readOnly) throw new LiveError('rejected', '手机已在另一个窗口打开，请去那边写');
                if (!subApi.status({ manual: false }).configured) throw new LiveError('unconfigured', CONFIGURE);
            } catch (error) { return Promise.reject(error); }
            const controller = new AbortController(), { signal } = controller, untrack = kernel.requests.track(controller);
            const ask = async messages => {
                const { text } = await subApi.request({ messages, signal, purpose: 'live-daily', priority: 'interactive', manual: false });
                signal.throwIfAborted();
                return text;
            };
            const job = { controller };
            failed.delete(key);
            running.set(key, job);
            job.done = Promise.resolve().then(() => work({ signal, ask })).catch(error => {
                if (signal.aborted) throw new LiveError('cancelled', '先不写了');
                failed.set(key, { kind: error?.kind ?? '', message: error?.message || '没有写成，再试一次' });
                throw error;
            }).finally(() => { untrack(); if (running.get(key) === job) running.delete(key); changed(); });
            changed();
            return job.done;
        },
        stop() {
            for (const { controller } of running.values()) controller.abort(new LiveError('cancelled', '已停止'));
            failed.clear();
        },
    };
}
