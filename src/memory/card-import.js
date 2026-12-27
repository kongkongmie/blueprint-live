import { cardFieldPeople, classifyCard } from './card-kind.js';
import { hashText } from './context-reader.js';
import { looksLikePerson, peopleInEntry } from './lore-people.js';

export const defaultBookNames = catalog => new Set([
    ...(catalog.boundBooks ?? []).filter(book => book.scope !== 'global').map(book => book.name),
    catalog.embeddedBook?.name,
].filter(Boolean));

/** 按所选卡读书。内嵌书随卡读取，避免误用当前聊天的内嵌书。 */
export async function readCardImport(host, card, story = []) {
    const name = card.charName ?? card.name;
    const fields = card.fields ?? ['description', 'personality', 'scenario', 'first_mes', 'mes_example']
        .flatMap(id => card[id] ? [{ id, label: id, content: card[id] }] : []);
    const embedded = card.embeddedBook?.entries ?? (card.character_book?.entries ?? []).map((entry, index) => ({
        ...entry, book: '__embedded__', uid: String(entry.uid ?? entry.id ?? index),
        title: entry.name, disabled: entry.enabled === false || entry.disable === true,
    }));
    const names = [...defaultBookNames(card)].filter(name => name !== (card.embeddedBook?.name ?? '__embedded__'));
    const books = await Promise.all(names.map(async book => {
        const loaded = await host.readWorldBook?.(book);
        return (loaded?.entries ?? []).map(entry => ({ ...entry, book }));
    }));
    const entries = [...embedded, ...books.flat()].filter(entry => !entry.disabled);
    const profiles = entries.flatMap(entry => peopleInEntry(entry).filter(looksLikePerson));
    return { ...classifyCard({ name, fields, entries, story }), name, avatar: card.avatar ?? '', fields, entries, profiles, fieldPeople: cardFieldPeople(fields, name) };
}

const materials = new Map();
const keyOf = card => JSON.stringify([card.avatar, card.name, card.fingerprint]);

/** 存档只保留索引。聊天绑书不同，即使头像相同也不会串用。 */
export function cardImportData(imported) {
    const { avatar, name, kind, people, tokens, fields, entries } = imported;
    const raw = JSON.stringify([fields, entries]);
    const cardImport = { avatar, name, kind, people, tokens, fingerprint: hashText(raw, raw.length) };
    const key = keyOf(cardImport);
    materials.delete(key);
    materials.set(key, imported);
    if (materials.size > 24) materials.delete(materials.keys().next().value);
    const storyPeople = people.filter(person => imported.profiles.some(profile => profile.name === person.name))
        .map(person => ({ ...person, brief: '世界书里的人' }));
    return { cardImport, storyPeople };
}

export const cardMaterial = card => card && (materials.get(keyOf(card)) ?? null);
export const forgetCardMaterial = card => card && materials.delete(keyOf(card));
