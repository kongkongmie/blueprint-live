export function matchLocalCardBook(settings, avatar, context) {
    const entries = settings.localCards?.[avatar]?.character_book?.entries ?? [];
    const query = context.map(text => String(text ?? '').slice(-3000)).join('\n').toLowerCase();
    const matches = keys => keys?.some(key => key.trim() && query.includes(key.trim().toLowerCase()));
    let remaining = 6000;
    const result = [];
    for (const entry of [...entries].sort((a, b) => a.insertion_order - b.insertion_order)) {
        if (!remaining) break;
        if (entry.enabled === false || !entry.content.trim()) continue;
        if (!entry.constant && (!matches(entry.keys) || entry.selective && !matches(entry.secondary_keys))) continue;
        const content = entry.content.slice(0, remaining);
        remaining -= content.length;
        result.push({ title: entry.name || '角色卡世界书', content });
    }
    return result;
}
