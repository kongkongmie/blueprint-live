// 同一个酒馆里装着喵喵文生图时，看一眼它的设置。只读，绝不改它的东西。
const text = value => typeof value === 'string' ? value : '';

export function createMiaoReader(ctx) {
    const settings = () => ctx().extensionSettings?.miao_nai_image ?? {};
    return {
        profiles: () => Array.isArray(settings().profiles) ? structuredClone(settings().profiles) : [],
        /** 它存着的 key 指纹（酒馆里那把），酒馆换 key 时它会自己清空。 */
        keyHash: () => /^[a-f0-9]{64}$/.test(settings().keyHash) ? settings().keyHash : '',
        queueUrl: () => text(settings().queueUrl),
    };
}
