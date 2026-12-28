import { validSavePart } from './schema.js';
import { mergeSave } from './save-merge.js';

function validParts(parts) {
    try { return parts?.main && Object.entries(parts).every(([key, text]) => validSavePart(JSON.parse(text), key)); }
    catch { return false; }
}

function recoverSlot(left, doc, base) {
    if (!left?.parts || !Array.isArray(left.gone ?? [])) return null;
    const pending = left.first?.id === doc?.id && left.first?.stamp === doc?.stamp && !!doc;
    const firstPage = left.id === null && Array.isArray(doc?.journalRoots) && doc.journalRoots.includes(left.page);
    if (!pending && !firstPage && left.id !== (doc?.id ?? null)) return null;
    if (!left.before && left.base !== (doc?.stamp ?? null)) return null;
    const before = { ...base };
    if (left.before) {
        for (const key of [...Object.keys(left.parts), ...left.gone ?? []]) delete before[key];
        Object.assign(before, left.before);
    }
    const mine = { ...before, ...left.parts };
    for (const key of left.gone ?? []) delete mine[key];
    try {
        if (!validParts(mine)) return null;
        const conflicts = validParts(left.clash) ? [left.clash] : [];
        if (!base.main) return { parts: mine, conflicts };
        const merged = mergeSave(before, mine, base, { strict: true });
        if (JSON.parse(mine.main).enabled === false) {
            merged.parts.main = JSON.stringify({ ...JSON.parse(merged.parts.main), enabled: false });
        }
        if (merged.clash.length) conflicts.push(mine);
        return { parts: merged.parts, conflicts };
    } catch { return null; }
}

export function recoverJournal(slots, doc, base) {
    let parts = base;
    const keys = [], conflicts = [], roots = new Set();
    for (const [key, left] of slots ?? []) {
        const recovered = recoverSlot(left, doc, parts);
        if (!recovered) continue;
        keys.push(key);
        if (!doc && typeof left.page === 'string') roots.add(left.page);
        parts = recovered.parts;
        conflicts.push(...recovered.conflicts);
    }
    return { parts, keys, conflicts, roots: [...roots] };
}

export async function recoverBackup(past, readParts) {
    const valid = [];
    let chosen;
    for (const item of past) {
        if (!item?.parts?.main) continue;
        try {
            const parts = await readParts(item.parts);
            chosen ??= { item, parts };
            valid.push(item);
        } catch (cause) { if (cause.code !== 'SAVE_BROKEN') throw cause; }
    }
    return chosen ? { ...chosen, past: valid } : null;
}
