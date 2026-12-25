export const LIFE_BACKUP_MIB = 64;
export const BACKUP_WARNING = '带图备份快到 64 MB 了。可以清理没人用的图，或导出时取消勾选图片。';

export function backupNearLimit(chars) {
    return chars >= LIFE_BACKUP_MIB * 1024 * 1024 * 0.8;
}

export function measureImages(read) {
    const sizes = new Map();
    let extra = 0;
    return {
        get extra() { return extra; },
        async image(path, copies) {
            if (!sizes.has(path)) sizes.set(path, Promise.resolve(read?.(path)).catch(() => 0));
            const size = await sizes.get(path);
            extra += (size || 0) * copies;
            return '';
        },
    };
}
