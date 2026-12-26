import { assemblePersonaVerbatim, derivePersonaText, loreCardId, MAX_CARDS, normalizeCard, normalizeProfileDeck } from '../../memory/card-cleaner.js';
import { makeId } from '../../storage/schema.js';
import { LiveError } from '../errors.js';

export const emptyDeck = () => ({ version: 1, cleanedAt: 0, cleanedSource: null, cards: [] });

export function createDeckCards(deck, { readBook }) {
    const { store, clock, bus, getComposedState, requireOn, api } = deck;

    /** 写一张卡组：fn 就地改 deck；统一归一化、同步 personaCard、发事件。 */
    async function mutateDeck(contactId, fn, { forcePersona = false } = {}) {
        requireOn();
        const out = await store.mutatePhone(state => {
            const c = state.contacts[contactId];
            if (!c) throw new LiveError('not_found', `没有这个联系人：${contactId}`);
            const deck = normalizeProfileDeck(c.profileDeck ?? emptyDeck());
            const flags = { forcePersona };
            fn(deck, flags);
            const next = normalizeProfileDeck(deck);
            c.profileDeck = next;
            const persona = derivePersonaText(next);
            c.loreAuto = false; // 用户动过卡组，世界书不再自动覆盖
            if (persona !== null) c.personaCard = persona; // 卡组里有人设卡：personaCard 跟着启用中的人设卡走
            else if (flags.forcePersona) c.personaCard = ''; // 人设卡被显式删光：清空
            return structuredClone(next);
        });
        bus.emit('profile-deck:changed', { contactId });
        return out;
    }

    async function saveRawPersona(contactId, raw, { failedOnly = false } = {}) {
        const sources = (raw.fields ?? []).filter(f => f.content?.trim()).map(f => ({
            title: f.label, content: f.content, source: { type: f.id, title: f.label },
        }));
        const content = assemblePersonaVerbatim(sources);
        await store.mutatePhone(state => {
            requireOn();
            const contact = state.contacts[contactId];
            if (!contact) return;
            const deck = normalizeProfileDeck(contact.profileDeck);
            deck.cleanFailed = true;
            if (!failedOnly) deck.rawPersonaOnly = true;
            if (content && !failedOnly) {
                const index = deck.cards.findIndex(c => c.id === 'card-persona');
                const card = normalizeCard({
                    id: deck.cards[index]?.id ?? 'card-persona', kind: 'persona', content, copyMode: 'verbatim',
                    sources: sources.map(s => s.source),
                }, clock.now());
                if (index >= 0) deck.cards[index] = card;
                else if (deck.cards.length < MAX_CARDS) deck.cards.unshift(card);
                contact.personaCard = derivePersonaText(deck) ?? content;
            }
            contact.profileDeck = deck;
        });
        bus.emit('profile-deck:changed', { contactId });
    }

    const cardsApi = {
        getProfileDeck(contactId) {
            const c = getComposedState().contacts[contactId];
            return c?.profileDeck ? normalizeProfileDeck(c.profileDeck) : null;
        },

        async saveProfileDeck(contactId, deck) {
            requireOn();
            if (!deck || typeof deck !== 'object') throw new LiveError('rejected', '设定卡组格式不对');
            return mutateDeck(contactId, cur => {
                const next = normalizeProfileDeck(deck);
                if (!deck.cleanedAt && cur.cleanedAt) next.cleanedAt = cur.cleanedAt;
                if (!deck.cleanedSource && cur.cleanedSource) next.cleanedSource = cur.cleanedSource;
                Object.assign(cur, next);
            }, { forcePersona: true }).then(out => { bus.emit('contact:changed', { contactId }); return out; });
        },

        async upsertDeckCard(contactId, card) {
            requireOn();
            if (!card || typeof card !== 'object') throw new LiveError('rejected', '卡片格式不对');
            const now = clock.now();
            return mutateDeck(contactId, deck => {
                const idx = card.id ? deck.cards.findIndex(c => c.id === card.id) : -1;
                if (idx >= 0) deck.cards[idx] = normalizeCard({ ...deck.cards[idx], ...card, updatedAt: now }, now);
                else {
                    const kind = card.kind ?? 'custom';
                    const fresh = normalizeCard({ ...card, id: card.id || (kind === 'custom' ? makeId('card-custom', now) : undefined), updatedAt: now }, now);
                    if (deck.cards.some(c => c.id === fresh.id)) fresh.id = makeId('card-custom', now);
                    deck.cards.push(fresh);
                }
            }).then(out => { bus.emit('contact:changed', { contactId }); return out; });
        },

        async removeDeckCard(contactId, cardId) {
            requireOn();
            return mutateDeck(contactId, (deck, flags) => {
                const i = deck.cards.findIndex(c => c.id === cardId);
                if (i < 0) throw new LiveError('not_found', `没有这张卡：${cardId}`);
                if (deck.cards[i].kind === 'persona') flags.forcePersona = true;
                deck.cards.splice(i, 1);
            }).then(out => { bus.emit('contact:changed', { contactId }); return out; });
        },

        async moveDeckCard(contactId, cardId, dir) {
            requireOn();
            const step = dir === 'up' || dir === -1 ? -1 : (dir === 'down' || dir === 1 ? 1 : 0);
            if (!step) throw new LiveError('rejected', '方向只能是 up / down');
            return mutateDeck(contactId, deck => {
                const i = deck.cards.findIndex(c => c.id === cardId);
                if (i < 0) throw new LiveError('not_found', `没有这张卡：${cardId}`);
                const j = i + step;
                if (j < 0 || j >= deck.cards.length) return;
                [deck.cards[i], deck.cards[j]] = [deck.cards[j], deck.cards[i]];
            });
        },

        async insertLoreEntries(contactId, entries) {
            requireOn();
            const list = (Array.isArray(entries) ? entries : []).filter(e => e && e.book != null && e.uid != null);
            const now = clock.now();
            return mutateDeck(contactId, deck => {
                for (const e of list) {
                    const book = String(e.book), uid = String(e.uid);
                    const title = String(e.title ?? '').trim() || String(e.keys?.[0] ?? '') || `条目 ${uid}`;
                    const loreRef = { book, uid, keys: (Array.isArray(e.keys) ? e.keys : []).map(String).filter(Boolean), constant: !!e.constant };
                    const at = deck.cards.findIndex(c => c.loreRef && c.loreRef.book === book && String(c.loreRef.uid) === uid);
                    if (at >= 0) {
                        Object.assign(deck.cards[at], { title, content: String(e.content ?? ''), loreRef, updatedAt: now });
                        deck.cards[at].sources = [{ type: 'lore', book, uid, title }];
                    } else {
                        deck.cards.push(normalizeCard({
                            id: loreCardId(book, uid), kind: 'lore_entry', title, content: String(e.content ?? ''), copyMode: 'verbatim',
                            enabled: true, sources: [{ type: 'lore', book, uid, title }], loreRef, updatedAt: now,
                        }, now));
                    }
                }
            });
        },

        async refreshLoreCard(contactId, cardId) {
            requireOn();
            const deck = api.getProfileDeck(contactId);
            const card = deck?.cards.find(c => c.id === cardId);
            if (!card) throw new LiveError('not_found', `没有这张卡：${cardId}`);
            if (!card.loreRef) throw new LiveError('rejected', '这张卡不是世界书条目，没有可刷新的来源');
            const book = await readBook(card.loreRef.book);
            const entry = book.entries.find(e => String(e.uid) === String(card.loreRef.uid));
            if (!entry) throw new LiveError('not_found', `世界书「${card.loreRef.book}」里已经没有这个条目了`);
            const now = clock.now();
            return mutateDeck(contactId, d => {
                const t = d.cards.find(c => c.id === cardId);
                if (!t) throw new LiveError('not_found', `没有这张卡：${cardId}`);
                t.content = String(entry.content ?? '');
                if (entry.title) t.title = String(entry.title);
                t.loreRef = { ...t.loreRef, keys: (entry.keys ?? []).map(String), constant: !!entry.constant };
                t.updatedAt = now;
            });
        },
    };
    return { api: cardsApi, saveRawPersona };
}
