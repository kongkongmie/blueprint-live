import { LiveError } from './errors.js';

export const FROZEN_MESSAGE = '账号或存档已切换，请刷新页面';
export const frozenError = () => Object.assign(new LiveError('disabled', FROZEN_MESSAGE), { code: 'LIVE_FROZEN' });

// 这里拦截绕过副 API 的宿主操作，以及异步链醒来后才发出的下一笔请求。
const HOST_CALLS = new Set([
    'appendStoryNote', 'backupFloorChat', 'changeNpc', 'deleteUserFile', 'generateMain', 'listCardChats', 'listCards',
    'listWorldBooks', 'openHomeChat', 'readArchiveShard', 'readBackupImage', 'readCard', 'readForeignChat',
    'readModelImage', 'readStoryChat', 'readWorldBook', 'redrawMessage', 'removeFontFile', 'requestStoryTurn',
    'saveChat', 'saveFontFile', 'uploadUserFile', 'vector', 'visitUrl', 'writeArchiveShard', 'writeChatState', 'writeSettings',
]);
const SERVICES = {
    cards: true,
    drawKey: true,
    imageCleanup: true,
    lifeMeet: new Set(['scope', 'saveCard', 'syncCard', 'open', 'restore', 'create', 'verify', 'readSaved', 'removeRows',
        'waitForNativeSave', 'wear', 'takeOffLeftover', 'send', 'generate', 'swipe', 'refresh']),
    lines: new Set(['list', 'save', 'remove', 'test', 'resolve', 'upsert', 'setDefault', 'clear']),
};

function guardedCall(signal, call) {
    signal.throwIfAborted();
    const result = call();
    if (typeof result?.then !== 'function') return result;
    return new Promise((resolve, reject) => {
        const stop = () => reject(signal.reason);
        signal.addEventListener('abort', stop, { once: true });
        if (signal.aborted) stop();
        Promise.resolve(result).then(
            value => signal.aborted ? stop() : resolve(value),
            reject,
        ).finally(() => signal.removeEventListener('abort', stop));
    });
}

function wrapCalls(target, signal, keys) {
    return new Proxy(target, {
        get(obj, key, receiver) {
            const value = Reflect.get(obj, key, obj);
            return typeof value === 'function' && (keys === true || keys.has(key))
                ? (...args) => guardedCall(signal, () => value.apply(obj, args))
                : typeof value === 'function' ? value.bind(obj) : value;
        },
    });
}

export function guardSessionHost(rawHost, kernel, fetchImpl) {
    const signal = kernel.freezeSignal;
    // 每次现取：别的扩展可能在我们之后才换掉 window.fetch。
    const rawFetch = (...args) => (fetchImpl ? fetchImpl(...args) : rawHost.fetch ? rawHost.fetch(...args)
        : rawHost.window?.fetch ? rawHost.window.fetch(...args) : globalThis.fetch(...args));
    const fetch = (resource, options) => guardedCall(signal, () => rawFetch(resource, {
        ...options,
        signal: AbortSignal.any([signal, options?.signal ?? resource?.signal].filter(Boolean)),
    }));

    const guarded = wrapCalls(rawHost, signal, HOST_CALLS);
    const services = new Map();
    const host = new Proxy(guarded, {
        get(obj, key, receiver) {
            if (key === 'fetch') return fetch;
            const value = Reflect.get(obj, key, obj);
            if (!Object.hasOwn(SERVICES, key) || !value) return value;
            if (services.get(key)?.source !== value) {
                services.set(key, { source: value, proxy: wrapCalls(value, signal, SERVICES[key]) });
            }
            return services.get(key).proxy;
        },
    });
    return { host, fetch };
}

export function watchSaveSession({ save, kernel, store, bridge, power, context }) {
    function notice({ type }) {
        if (type === 'frozen') {
            kernel.freeze(() => bridge.freeze());
        } else if (!kernel.isFrozen() && ['merged', 'clash', 'restored'].includes(type)) {
            store.invalidate();
            const id = store.getLifeId(), settings = store.getSettings();
            if (id != null && (id === 'brain' ? !settings.brain : !settings.lives[id])) {
                store.selectLife(settings.lives[settings.activeLifeId] ? settings.activeLifeId : Object.keys(settings.lives)[0] ?? null);
                kernel.bus.emit('context:changed', context.get());
            }
            kernel.bus.emit('lives:changed', {});
            kernel.bus.emit('world:changed', {});
            void power.sync();
        }
        kernel.bus.emit('save:notice', { type });
    }
    const off = save?.onNotice(notice);
    if (save?.status().frozen) notice({ type: 'frozen' });
    return off;
}
