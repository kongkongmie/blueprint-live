import { looksLikePerson, peopleInEntry, readName } from './lore-people.js';
import { estimateTokens } from './request.js';

export const CARD_TOKEN_LIMIT = 20000;

export const CARD_PERSONA_FIELDS = new Set(['description', 'personality', 'char_desc', 'char_personality']);

const CHAR = /\{\{\s*char\s*\}\}|<char>/gi;
const NARRATOR = /^(?:旁白|世界(?:观)?|系统|GM|叙述者|主持人|(?:the\s+)?(?:narrator|world|system|game master))/i;
const TRAITS = /外貌|长相|性格|身高|眼睛|头发|年龄|岁|温柔|开朗|沉默寡言|话少|嘴硬心软|appearance|personality|height|eyes|hair|years old/i;
const WORLD_NAME = /世界|大陆|宇宙|群像|模拟器|\bRPG\b|\bworld\b/i;
const WORLD_TEXT = /世界观|世界设定|背景设定|world\s*(?:setting|building)/i;
const key = name => String(name).normalize('NFKC').trim().toLowerCase();

export function cardFieldPeople(fields, name) {
    const content = fields.filter(field => CARD_PERSONA_FIELDS.has(field.id)).map(field => field.content ?? '').join('\n');
    return peopleInEntry({ content: content.replace(CHAR, () => name) }).filter(looksLikePerson);
}

/** 根据原卡和启用条目认人。正文参与估算，但不参与认卡。 */
export function classifyCard({ name = '', aliases = [], fields = [], entries = [], story = [] } = {}) {
    const active = entries.filter(entry => entry && !entry.disabled);
    const card = readName(name);
    const names = [name, card?.name ?? '', ...(card?.aliases ?? []), ...aliases].map(key).filter(Boolean);
    const description = fields.filter(field => CARD_PERSONA_FIELDS.has(field.id))
        .map(field => field.content ?? '').join('\n');
    const narrator = [...description.matchAll(CHAR)].some(match => {
        const after = description.slice(match.index + match[0].length).replace(/^\s*(?:(?:是|担任|扮演|[:：]|\bis\b)\s*)?/, '');
        return NARRATOR.test(after);
    });
    const descriptionPeople = cardFieldPeople(fields, card?.name ?? name);
    const entryPeople = active.map(entry => peopleInEntry(entry).filter(looksLikePerson));
    const people = [];
    for (const person of [...descriptionPeople, ...entryPeople.flat()]) {
        const matching = new Set([person.name, ...person.aliases].map(key));
        const known = people.find(row => [row.name, ...row.aliases].some(alias => matching.has(key(alias))));
        if (known) known.aliases = [...new Set([...known.aliases, person.name, ...person.aliases])].filter(alias => alias !== known.name);
        else people.push({ name: person.name, aliases: [...person.aliases] });
    }
    const named = people.some(person => [person.name, ...person.aliases].some(alias => names.includes(key(alias))));
    const explicitTraits = fields.some(field => /^(?:char_)?personality$/.test(field.id) && String(field.content ?? '').trim());
    const describesSelf = card && (explicitTraits || TRAITS.test(description)
        && (description.search(CHAR) >= 0 || names.some(alias => key(description).includes(alias))));
    const tokens = [...fields, ...active, ...story].reduce((sum, item) => sum + estimateTokens(item.content ?? ''), 0);
    if (!narrator && (named || describesSelf)) {
        if (!named) people.unshift(card);
        return { kind: 'person', people, tokens, reason: '卡面有明确的主角' };
    }
    if (!narrator && people.length && people.length <= 4 && entryPeople.filter(rows => !rows.length).length <= 6) {
        return { kind: 'people', people, tokens, reason: '设定集中在少数角色身上' };
    }
    // 卡面资料少、又没有世界设定迹象时，沿用普通角色卡。
    if (!narrator && !people.length && (description.trim() || !entries.length) && active.length <= 6 && !WORLD_NAME.test(name) && !WORLD_TEXT.test(description)) {
        return { kind: 'person', people: [card ?? { name, aliases: [] }], tokens, reason: '卡面没有写世界设定' };
    }
    return { kind: 'world', people, tokens, reason: '卡面以世界设定或旁白为主' };
}

export const matchesPerson = (name, person) => [person.name, ...(person.aliases ?? [])].some(alias => key(alias) === key(name));
export const effectiveCardKind = appData => appData?.cardKind ?? appData?.cardImport?.kind;

export function cardNameIsHolder(appData) {
    const kind = effectiveCardKind(appData), card = appData?.cardImport;
    if (appData?.cardKind == null && kind === 'people' && (card?.people?.length ?? 0) < 2) return false; // 自动认出来的不足两人，拿不准就照旧显示卡名
    return kind === 'world' || (kind === 'people' && !card?.people?.some(person => matchesPerson(card.name, person)));
}

/** 卡名仍是整理与同层楼层的锚点。只有它属于这张卡时才应用当前判型。 */
export function isCardHolder(contact, appData) {
    if (!contact || contact.isBrain || contact.kind === 'group' || contact.homeChat?.isGroup) return false;
    const card = appData?.cardImport;
    if (card && contact.name === card.name && (contact.worldImportHolder || contact.source === 'main_card')
        && (!card.avatar || !(contact.homeChat?.avatar || contact.cardAvatar) || (contact.homeChat?.avatar || contact.cardAvatar) === card.avatar)) {
        return cardNameIsHolder(appData);
    }
    return contact.worldImportHolder === true;
}
