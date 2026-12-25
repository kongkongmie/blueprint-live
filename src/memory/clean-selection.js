import { cleanLoreRole } from './card-cleaner.js';

export const loreKey = (book, uid) => JSON.stringify([book, String(uid)]);
export const fieldRole = () => 'world';
export const defaultBookNames = catalog => new Set([...(catalog.boundBooks ?? []).map(b => b.name), catalog.embeddedBook?.name].filter(Boolean));
export const loreRole = (defaultBooks, book, entry) => defaultBooks.has(book) ? cleanLoreRole(entry) : 'ignore';

// 字段以 id 索引，书目以 [书名, uid] 索引。按素材顺序而非勾选顺序输出，原文不 trim。
export function buildCleanPlanFromSelection(catalog, { fieldsRoleMap = {}, loreSelections = {}, worldBookCache = {}, storySelections = {} } = {}) {
    const personaSources = [], extractSources = [];
    const defaultBooks = defaultBookNames(catalog);
    const lookup = (map, key) => map instanceof Map ? map.get(key) : Object.hasOwn(map, key) ? map[key] : undefined;
    function add(role, source) {
        if (!source.content?.trim()) return;
        // 目录沿用 content，提炼器也可按纯文本来源读取 text。
        source.text = source.content;
        if (role === 'persona') personaSources.push(source);
        if (role === 'world' || role === 'extract') extractSources.push(source);
    }
    for (const field of catalog.fields ?? []) {
        add(lookup(fieldsRoleMap, field.id) ?? fieldRole(field), {
            type: field.id, id: field.id, field: field.id, label: field.label, title: field.label, content: field.content,
        });
    }
    for (const [book, result] of worldBookCache instanceof Map ? worldBookCache : Object.entries(worldBookCache)) {
        for (const entry of Array.isArray(result) ? result : result.entries) {
            const uid = String(entry.uid);
            const role = lookup(loreSelections, loreKey(book, uid)) ?? loreRole(defaultBooks, book, entry);
            add(role, { type: 'lore', book, uid, title: entry.title, content: entry.content });
        }
    }
    for (const source of catalog.storySources ?? []) {
        const role = lookup(storySelections, source.type);
        add(role === false ? 'ignore' : (role ?? 'world'), { ...source });
    }
    const chars = sources => sources.reduce((sum, s) => sum + s.content.length, 0);
    const personaChars = chars(personaSources), extractChars = chars(extractSources);
    return { personaSources, extractSources, rawChars: personaChars + extractChars, personaCount: personaSources.length,
        extractCount: extractSources.length, personaChars, extractChars };
}
