// A daily point is the last saved state of a local calendar date, not a copy
// of every block. Exceptional checkpoints have their own bounded budgets.
const LIMIT = { daily: 7, upgrade: 5, conflict: 5, restore: 5, legacy: 5 };
export const localDate = at => {
    const d = new Date(at);
    return Number.isFinite(d.getTime()) ? [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-') : null;
};
const keyOf = item => JSON.stringify([item.at, item.app, Object.entries(item.parts ?? {}).sort(([a], [b]) => a.localeCompare(b))]);

// Old indexes don't distinguish version checkpoints from daily checkpoints.
// Keep their newest non-conflict record per date as a provisional daily point,
// and preserve their other records in a separate legacy bucket.
function classify(items) {
    const dates = new Set(items.filter(item => Array.isArray(item.reasons) && item.reasons.includes('daily')).map(item => item.date ?? localDate(item.at)));
    return items.map(item => {
        if (Array.isArray(item.reasons) && item.reasons.some(reason => Object.hasOwn(LIMIT, reason))) return item;
        if (item.clash) return { ...item, reasons: ['conflict'] };
        const date = localDate(item.at);
        if (!date || dates.has(date)) return { ...item, reasons: ['legacy'] };
        dates.add(date);
        return { ...item, date, reasons: ['daily', 'legacy'] };
    });
}

export function retainPast(items) {
    const ordered = [...items].sort((a, b) => b.at - a.at);
    const distinct = new Map();
    for (const item of classify(ordered)) {
        const key = keyOf(item), prev = distinct.get(key);
        distinct.set(key, prev ? { ...prev, reasons: [...new Set([...prev.reasons, ...item.reasons])], date: prev.date ?? item.date } : item);
    }
    const count = {}, dates = new Set(), kept = [];
    for (const item of distinct.values()) {
        const date = item.date ?? localDate(item.at);
        const reasons = item.reasons.filter(reason => {
            if (!Object.hasOwn(LIMIT, reason) || (count[reason] ?? 0) >= LIMIT[reason]) return false;
            if (reason === 'daily') {
                if (!date || dates.has(date)) return false;
                dates.add(date);
            }
            count[reason] = (count[reason] ?? 0) + 1;
            return true;
        });
        if (reasons.length) kept.push({ ...item, ...(date && { date }), reasons });
    }
    return kept;
}

export function snapshotBefore(from, at, version, extra = []) {
    if (!from) return [];
    const date = from.date ?? localDate(from.at);
    const reasons = [...extra];
    if (date && date !== localDate(at)) reasons.push('daily');
    if (from.app !== version) reasons.push('upgrade');
    return [...(reasons.length ? [{ at: from.at, app: from.app, parts: from.parts, date, reasons }] : []), ...(from.past ?? [])];
}
