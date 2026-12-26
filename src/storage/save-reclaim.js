import { SHARD_REF_RE } from './archive.js';

const refs = texts => new Set(texts.flatMap(text =>
    [...text.matchAll(/\/user\/files\/(bp-live-[\w-]+-\d+\.json)/g)].map(match => match[1])));

export function archiveTrash(previous, before, after, at, removed) {
    const active = refs(Object.values(after));
    const waiting = Object.fromEntries([...refs(Object.values(before))].map(file => [file, at]));
    return Object.fromEntries(Object.entries({ ...waiting, ...previous }).filter(([file]) => !active.has(file) && !removed.has(file)));
}

export async function reclaimArchives({ doc, parts, readParts, readIndex, current, io, delay, removed, cache }) {
    const due = Object.entries(doc.archiveTrash).filter(([file, since]) =>
        !removed.has(file) && SHARD_REF_RE.test('/user/files/' + file) && doc.at - since > delay);
    if (!due.length || io.noArchiveReclaim) return;
    const files = new Map(doc.past.flatMap(item => Object.entries(item.parts).map(([key, file]) => [file, key])));
    for (const file of cache.keys()) if (!files.has(file)) cache.delete(file);
    await Promise.all([...files].map(async ([file, key]) => {
        if (cache.has(file)) return;
        try {
            const block = await readParts({ [key]: file }, parts);
            cache.set(file, refs(Object.values(block)));
        } catch (cause) {
            if (cause.code === 'SAVE_OWNER') throw cause;
            cache.set(file, null);
        }
    }));
    if ([...cache.values()].includes(null)) return;
    const kept = refs(Object.values(parts));
    for (const names of cache.values()) for (const file of names) kept.add(file);
    for (const [file] of due) {
        if (kept.has(file) || refs(Object.values(current())).has(file)) continue;
        if ((await readIndex())?.stamp !== doc.stamp) return;
        if (refs(Object.values(current())).has(file)) continue;
        await io.remove(file);
        removed.add(file);
    }
}
