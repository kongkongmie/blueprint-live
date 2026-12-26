import { validSavePart } from './schema.js';

export function recoverJournal(left, doc, base) {
    if (!left || left.id !== (doc?.id ?? null) || left.base !== (doc?.stamp ?? null)) return null;
    const parts = { ...base, ...left.parts };
    for (const key of left.gone ?? []) delete parts[key];
    if (!parts.main) return null;
    try {
        return Object.values(parts).every(text => validSavePart(JSON.parse(text))) ? parts : null;
    } catch { return null; }
}

export async function recoverBackup(past, readParts) {
    const valid = [];
    for (const item of past) {
        try { valid.push({ item, parts: await readParts(item.parts) }); }
        catch (cause) { if (cause.code !== 'SAVE_BROKEN') throw cause; }
    }
    if (!valid.length) return null;
    return { ...valid[0], past: valid.map(entry => entry.item) };
}
