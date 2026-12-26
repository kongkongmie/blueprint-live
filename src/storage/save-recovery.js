import { validSavePart } from './schema.js';
import { mergeSave } from './save-merge.js';

const validParts = parts => parts?.main &&
    Object.entries(parts).every(([key, text]) => validSavePart(JSON.parse(text), key));

export function recoverJournal(left, doc, base) {
    if (!left?.parts || !Array.isArray(left.gone ?? [])) return null;
    const pending = left.first?.id === doc?.id && left.first?.stamp === doc?.stamp && !!doc;
    if (!pending && left.id !== (doc?.id ?? null)) return null;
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
        if (!doc) return { parts: mine };
        const merged = mergeSave(before, mine, base, { strict: true });
        if (JSON.parse(mine.main).enabled === false) {
            merged.parts.main = JSON.stringify({ ...JSON.parse(merged.parts.main), enabled: false });
        }
        return { parts: merged.parts, lost: validParts(left.clash) ? left.clash : merged.clash.length ? mine : null };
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
