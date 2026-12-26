// 内核：总开关状态机、模块注册、受控定时器与请求登记。
// 「关掉就是零」的落点：setEnabled(false) 同步完成 ① 终止所有登记的请求 ② 清空所有登记的定时器
// ③ 反序调用各模块 deactivate（解绑酒馆事件、清空注入）。dispose 可重复调用。

import { createBus } from './bus.js';
import { LiveError, makeAbortReason } from './errors.js';
import { frozenError } from './session-freeze.js';

export function createKernel({ clock, logger = console } = {}) {
    if (!clock) throw new TypeError('createKernel 需要 clock');
    const bus = createBus({ onError: (error, event) => logger.error?.(`[蓝图Live] 事件 ${event} 的处理器出错`, error) });
    const modules = [];
    const active = new Set();
    const beforeDisable = [];
    const timerIds = new Set();
    const requests = new Set();
    const frozen = new AbortController();
    let state = 'created'; // created | enabled | disabled | disposed
    let chain = Promise.resolve();

    const timers = {
        setTimeout(fn, ms) {
            if (state === 'disposed' || frozen.signal.aborted) return null;
            const id = clock.setTimeout(() => { timerIds.delete(id); fn(); }, ms);
            timerIds.add(id);
            return id;
        },
        clearTimeout(id) { if (id == null) return; timerIds.delete(id); clock.clearTimeout(id); },
        clearAll() { for (const id of [...timerIds]) clock.clearTimeout(id); timerIds.clear(); },
        count: () => timerIds.size,
    };

    const requestRegistry = {
        /** 登记一个 AbortController；返回登记句柄的释放函数。 */
        track(controller) {
            if (frozen.signal.aborted) controller.abort(frozen.signal.reason);
            else requests.add(controller);
            return () => requests.delete(controller);
        },
        abortAll(reason) { for (const c of [...requests]) { try { c.abort(reason); } catch { /* ignore */ } } requests.clear(); },
        count: () => requests.size,
    };

    const kernel = {
        bus, timers, requests: requestRegistry, clock, logger,
        get state() { return state; },
        isEnabled: () => state === 'enabled' && !frozen.signal.aborted,
        isDisposed: () => state === 'disposed',
        isFrozen: () => frozen.signal.aborted,
        freezeSignal: frozen.signal,
        guardSession: () => frozen.signal.throwIfAborted(),
        freeze(clearBridge) {
            if (frozen.signal.aborted) return;
            frozen.abort(frozenError());
            requestRegistry.abortAll(frozen.signal.reason);
            timers.clearAll();
            try { clearBridge(); } catch (e) { logger.error?.('[蓝图Live] 清理旧注入失败', e); }
            bus.emit('session:frozen', { message: frozen.signal.reason.message });
            const run = chain.then(async () => {
                await shutdown();
                bus.emit('enabled:changed', { enabled: false });
            });
            chain = run.catch(() => {});
        },
        /** 所有会产生请求 / 定时器 / 注入的入口先过这里。 */
        guard() {
            kernel.guardSession();
            if (state !== 'enabled') throw new LiveError('disabled', 'Live 总开关未开启', { retryable: false });
        },
        registerModule(mod) {
            if (!mod?.id) throw new TypeError('模块需要 id');
            if (modules.some(m => m.id === mod.id)) throw new Error(`模块重复注册：${mod.id}`);
            modules.push(mod);
            return mod;
        },
        getModule: id => modules.find(m => m.id === id) ?? null,
        /** 关闭前钩子（「现在整理」）：只在 setEnabled(false,{consolidate:true}) 且仍处于开启时执行。 */
        onBeforeDisable(fn) { beforeDisable.push(fn); return () => { const i = beforeDisable.indexOf(fn); if (i >= 0) beforeDisable.splice(i, 1); }; },

        /** 初始化：按持久化的开关状态进入 enabled / disabled。disabled 时同样走一遍清理（清残留注入），但不启动任何东西。 */
        start(enabled) { return kernel.setEnabled(!!enabled, { initial: true }); },

        setEnabled(next, opts = {}) {
            const run = chain.then(() => transition(!!next, opts));
            chain = run.catch(() => {});
            return run;
        },

        /** 可重复调用。 */
        dispose() {
            const run = chain.then(async () => {
                if (state === 'disposed') return;
                await shutdown();
                state = 'disposed';
                for (const mod of [...modules].reverse()) { try { await mod.dispose?.(kernel); } catch (e) { logger.error?.('[蓝图Live] dispose 出错', e); } }
                bus.clear();
            });
            chain = run.catch(() => {});
            return run;
        },
    };

    async function shutdown() {
        state = state === 'disposed' ? 'disposed' : 'disabled';
        requestRegistry.abortAll(makeAbortReason('AbortError', 'Live 已关闭'));
        timers.clearAll();
        for (const mod of [...modules].reverse()) {
            if (!active.has(mod.id) && !mod.alwaysCleanup) continue;
            active.delete(mod.id);
            try { await mod.deactivate?.(kernel); } catch (e) { logger.error?.(`[蓝图Live] 模块 ${mod.id} deactivate 出错`, e); }
        }
        timers.clearAll();
    }

    async function transition(next, opts) {
        kernel.guardSession();
        if (state === 'disposed') return false;
        if (next) {
            if (state === 'enabled') return true;
            state = 'enabled';
            for (const mod of modules) {
                kernel.guardSession();
                try { await mod.activate?.(kernel); active.add(mod.id); } catch (e) { logger.error?.(`[蓝图Live] 模块 ${mod.id} activate 出错`, e); }
            }
            kernel.guardSession();
            bus.emit('enabled:changed', { enabled: true });
            return true;
        }
        const wasEnabled = state === 'enabled';
        if (wasEnabled && opts.consolidate) {
            for (const fn of [...beforeDisable]) { try { await fn(); } catch (e) { logger.error?.('[蓝图Live] 关闭前整理出错', e); } }
        }
        kernel.guardSession();
        if (state === 'disabled' && !opts.initial) return false; // 已经关了：不重复清理
        // 初始启动为 disabled：让模块清掉上次遗留的注入（只写本地变量，不发请求）。
        if (!wasEnabled) {
            state = 'disabled';
            for (const mod of [...modules].reverse()) { try { await mod.cleanupWhenDisabled?.(kernel); } catch (e) { logger.error?.(`[蓝图Live] 模块 ${mod.id} 清理出错`, e); } }
            bus.emit('enabled:changed', { enabled: false });
            return false;
        }
        await shutdown();
        bus.emit('enabled:changed', { enabled: false });
        return false;
    }

    return kernel;
}
