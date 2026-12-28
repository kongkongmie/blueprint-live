// 事件总线与页面级自动解绑器。处理器报错不会影响其他处理器，也不会冒到发射方。

export function createBus({ onError } = {}) {
    const map = new Map();

    function on(event, handler) {
        if (typeof handler !== 'function') throw new TypeError('事件处理器必须是函数');
        let set = map.get(event);
        if (!set) map.set(event, (set = new Set()));
        set.add(handler);
        return () => { set.delete(handler); };
    }

    function emit(event, payload) {
        const set = map.get(event);
        if (!set) return;
        for (const handler of [...set]) {
            try { handler(payload); } catch (error) { onError?.(error, event); }
        }
    }

    /** 作用域：版式包 / App 用它注册监听，切页或卸载时 dispose 一次全部解绑。 */
    function scope() {
        const offs = [];
        return {
            on(event, handler) { const off = on(event, handler); offs.push(off); return off; },
            dispose() { for (const off of offs.splice(0)) off(); },
        };
    }

    return {
        on, emit, scope,
        clear() { map.clear(); },
        count(event) { return event === undefined ? [...map.values()].reduce((n, s) => n + s.size, 0) : (map.get(event)?.size ?? 0); },
    };
}
