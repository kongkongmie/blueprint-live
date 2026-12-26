export function createSaveOwner(onFreeze) {
    let id, frozen;
    return {
        check(doc) {
            if (frozen) throw frozen;
            const next = doc?.id ?? null;
            if (id !== undefined && next !== id) this.freeze();
            return doc;
        },
        bind(doc) { id = doc?.id ?? null; },
        get frozen() { return !!frozen; },
        freeze() {
            if (!frozen) {
                frozen = Object.assign(new Error('账号或存档已切换，这一页已停止保存，请刷新页面。'), { code: 'SAVE_OWNER' });
                onFreeze(frozen);
            }
            throw frozen;
        },
    };
}
