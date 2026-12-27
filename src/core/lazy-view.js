// 组合视图按需复制：存储层给的是冻结快照，谁用到哪一块才复制哪一块，复制过的留着。
// 对使用者来说和整份 structuredClone 一样，可以随便改，改不到存档。

/** 在 target 上放一个用到才算的字段；读一次或被赋值后就是普通字段。 */
export function lazyField(target, key, make) {
    const settle = value => {
        Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
        return value;
    };
    Object.defineProperty(target, key, { get: () => settle(make()), set: settle, enumerable: true, configurable: true });
}

/** 浅拷贝一层：还没算的字段接着推迟，不像 {...source} 那样全部展开。patch 里的函数也是用到才算。 */
export function lazyCopy(source, patch = {}, keys = Object.keys(source)) {
    const out = {};
    for (const key of keys) {
        if (patch[key]) lazyField(out, key, () => patch[key](source[key]));
        else if (Object.getOwnPropertyDescriptor(source, key).get) lazyField(out, key, () => source[key]);
        else out[key] = source[key];
    }
    return out;
}

/** 复制 source。depth 层以内的对象逐字段推迟，再往下整块复制。没冻结的可能随后被改，当场复制。 */
export function lazyClone(source, depth = 0) {
    if (source === null || typeof source !== 'object') return source;
    if (!depth || Array.isArray(source) || !Object.isFrozen(source)) return structuredClone(source);
    const out = {};
    for (const key of Object.keys(source)) {
        const value = source[key];
        if (value === null || typeof value !== 'object') out[key] = value;
        else lazyField(out, key, () => lazyClone(value, depth - 1));
    }
    return out;
}
