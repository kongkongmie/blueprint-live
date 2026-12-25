// 可注入时钟（ClockProvider）。真实时钟与假时钟接口一致：now / setTimeout / clearTimeout / pending。
// 假时钟只在测试与验收脚本里使用，用 advance(ms) 快进并按序触发到期定时器。

export function createRealClock() {
    const live = new Set();
    return {
        now: () => Date.now(),
        setTimeout(fn, ms) {
            const id = setTimeout(() => { live.delete(id); fn(); }, ms);
            live.add(id);
            return id;
        },
        clearTimeout(id) { clearTimeout(id); live.delete(id); },
        pending: () => live.size,
    };
}

export function createFakeClock(start = 0) {
    let t = start;
    let seq = 0;
    const timers = new Map(); // id -> { at, fn, seq }
    const settle = () => new Promise(resolve => (globalThis.setImmediate ?? setTimeout)(resolve));

    function nextDue(limit) {
        let best = null;
        for (const [id, timer] of timers) {
            if (timer.at > limit) continue;
            if (!best || timer.at < best.timer.at || (timer.at === best.timer.at && timer.seq < best.timer.seq)) best = { id, timer };
        }
        return best;
    }

    return {
        now: () => t,
        setTimeout(fn, ms) {
            const id = ++seq;
            timers.set(id, { at: t + Math.max(0, Number(ms) || 0), fn, seq: id });
            return id;
        },
        clearTimeout(id) { timers.delete(id); },
        pending: () => timers.size,
        /** 快进 ms 毫秒：到期定时器按时间顺序触发，每次触发后让出微任务，使异步链推进。 */
        async advance(ms) {
            const target = t + ms;
            await settle();
            for (;;) {
                const due = nextDue(target);
                if (!due) break;
                timers.delete(due.id);
                t = Math.max(t, due.timer.at);
                due.timer.fn();
                await settle();
            }
            t = target;
            await settle();
        },
        /** 让已就绪的 Promise 链先跑完，不推进时间。 */
        settle,
        set(ms) { t = ms; },
    };
}
