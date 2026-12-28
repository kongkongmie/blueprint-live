// 首次清洗写存档的那几步：联系人的人设卡、还没加上的人、失败时退回原样。
import { derivePersonaText, estimateDeckStats, MAX_CARDS, normalizeCard, normalizeProfileDeck } from '../../memory/card-cleaner.js';
import { nameKey } from '../../memory/clean/people.js';
import { applyCleanPlaces } from '../../memory/story-places.js';
import { sameStoryChat } from '../state-view.js';
import { emptyDeck } from './deck-cards.js';

const namesOf = row => [row.name, ...(row.aliases ?? [])].map(nameKey);
export const sameName = (a, b) => { const mine = namesOf(a); return namesOf(b).some(name => mine.includes(name)); };

/** 是不是这张卡里的人。同一张卡在别的开局加过的，人设也共用。 */
export function fromCard(contact, { lifeId, home, raw, contact: target, netId }) {
    if (!contact || contact.isBrain || contact.kind === 'group') return false;
    if (contact.id === target?.id) return true;
    if (lifeId != null) return !!raw.avatar && (contact.cardAvatar === raw.avatar || contact.homeChat?.avatar === raw.avatar) || (!!netId && contact.netId === netId);
    if (contact.personaSource === 'phone') return false;
    return sameStoryChat(contact.homeChat, home) || (!home?.isGroup && !!home?.avatar && contact.homeChat?.avatar === home.avatar && !contact.homeChat.isGroup);
}

/** 人设卡换成照抄的原文。用户自己改过的（和上次清洗写进去的对不上）不动，返回改过的人名。 */
export function writePersonas(phone, { target, card, oldCard, placeData, sources, apiRoute, missing, now }) {
    const edited = [];
    for (const contact of Object.values(phone.contacts)) {
        if (!fromCard(contact, target)) continue;
        const deck = normalizeProfileDeck(contact.profileDeck ?? emptyDeck());
        const person = card.people.find(row => sameName(contact, row)), before = (oldCard?.people ?? []).find(row => sameName(contact, row));
        const at = deck.cards.findIndex(item => item.id === 'card-persona'), current = deck.cards[at];
        const own = !!(before?.core && current && current.content.trim() !== before.core.trim() && current.content.trim() !== person?.core?.trim());
        if (own) edited.push(contact.name);
        else if (person?.core) {
            // 世界书自动带进来、没改过的那几条，内容已经在新人设里了
            deck.cards = deck.cards.filter(item => item.loreOriginal === undefined || item.content !== item.loreOriginal);
            const next = normalizeCard({ ...current, id: 'card-persona', kind: 'persona', title: '人设', content: person.core, copyMode: 'verbatim', enabled: true, sources, updatedAt: now }, now);
            const index = deck.cards.findIndex(item => item.id === 'card-persona');
            if (index >= 0) deck.cards[index] = next; else if (deck.cards.length < MAX_CARDS) deck.cards.unshift(next);
        }
        const isTarget = contact.id === target.contact?.id;
        if (target.lifeId != null) contact.netId ||= target.netId;
        delete deck.cleanFailed; delete deck.rawPersonaOnly; delete deck.cleanRetry;
        Object.assign(deck, { cleanedAt: now, cleanedSource: {
            chatId: String(target.chatId ?? ''), charName: target.name, books: [...new Set(sources.map(source => source.book).filter(Boolean))],
            apiRoute, rawChars: 0, outTokens: estimateDeckStats(deck).totalTokens,
        }, ...(isTarget && missing.length && { cleanRetry: { missing, chatId: String(target.chatId ?? ''), apiRoute, sources } }) });
        contact.profileDeck = normalizeProfileDeck(deck);
        contact.loreAuto = false;
        const persona = derivePersonaText(contact.profileDeck);
        if (persona !== null) contact.personaCard = persona;
        if (isTarget && placeData) applyCleanPlaces(contact, placeData);
    }
    return edited;
}

/** 洗出来的人进「还没加上」的名单；用户说过不要的继续不要。 */
export function mergeStoryPeople(old, people, card, netId = '') {
    const merged = (old ?? []).map(row => ({ ...row }));
    for (const person of people) {
        const cardCore = card.people.find(row => sameName(row, person))?.core;
        const saved = merged.find(row => (row.netId || '') === netId && sameName(row, person))
            ?? (netId ? merged.find(row => !row.netId && sameName(row, person)) : undefined);
        const next = { name: person.name, aliases: person.aliases, brief: person.brief || saved?.brief || '卡里的人', ...(!cardCore && person.core && { text: person.core }), ...(netId && { netId }) };
        if (saved) { Object.assign(saved, next); if (cardCore) delete saved.text; } else merged.push(next);
    }
    return merged;
}
