import { rememberStoryCardHolders } from './card-contacts.js';
import { createCardHolderRecheck } from './card-holder-recheck.js';
import { cardImportData, cardMaterial, forgetCardMaterial, readCardImport } from '../memory/card-import.js';
// 从世界书认人：没人设的正文联系人自动补上「姓名：TA」那条；整理设定时把主要人物存成「还没加上」的灰头像。
// 只管正文手机（store 是 store.story）。只读当前角色卡挂着、聊天绑定和全局启用的世界书；停用的条目不看。补过的人设随世界书更新，用户动过手就不再碰。
import { loreProfile, looksLikePerson } from '../memory/lore-people.js';
import { derivePersonaText, loreCardId, MAX_CARDS, normalizeCard, normalizeProfileDeck } from '../memory/card-cleaner.js';
import { isContactHomeChat } from './state-view.js';

const MAX_PEOPLE = 40;

/** 把世界书原文放进人设卡；来源写在卡上。 */
import { sameStoryChat, storyChatKey } from './story-chat-key.js';

export function putLorePersona(contact, { text, sources = [], fromCard = false }, now) {
    const deck = normalizeProfileDeck(contact.profileDeck);
    const card = normalizeCard({ id: 'card-persona', kind: 'persona', title: fromCard ? '人设 · 来自角色卡' : '人设 · 来自世界书', content: text, copyMode: 'verbatim', sources, updatedAt: now }, now);
    const at = deck.cards.findIndex(c => c.id === card.id);
    if (at >= 0) deck.cards[at] = card; else deck.cards.unshift(card);
    Object.assign(contact, { profileDeck: deck, personaCard: text, loreAuto: true });
}

/** 每条世界书人设单独留一张卡，卡片手改后保留。 */
export function syncLorePersonas(contact, matches, now) {
    if (!matches.length) return false;
    const deck = normalizeProfileDeck(contact.profileDeck, contact.personaCard);
    if (contact.loreAuto === false && (!deck.cards.some(card => card.loreOriginal !== undefined) || contact.personaCard !== derivePersonaText(deck))) return false;
    let changed = false;
    for (const person of matches) {
        const { book, uid } = person.source;
        const id = loreCardId(book, uid);
        const at = deck.cards.findIndex(card => card.id === id);
        const old = deck.cards[at];
        if (old && (old.content !== old.loreOriginal || old.content === person.text)) continue;
        if (!old && deck.cards.length >= MAX_CARDS) break;
        const card = normalizeCard({
            ...old, id, kind: 'persona', title: old?.title ?? person.source.title,
            content: person.text, loreOriginal: person.text, copyMode: 'verbatim',
            sources: [{ type: 'lore', ...person.source }], updatedAt: now,
        }, now);
        if (old) deck.cards[at] = card; else deck.cards.push(card);
        changed = true;
    }
    if (changed) Object.assign(contact, { profileDeck: deck, personaCard: derivePersonaText(deck), loreAuto: true });
    return changed;
}

export function createLorePeople(ctx, rootStore) {
    const { host, store, kernel, clock, bus, logger = console } = ctx;
    let offs = [], cache = null, running = null, again = false;
    const recheckHolders = createCardHolderRecheck(ctx);

    const inStory = () => ctx.isStoryChat() && host.getChatId?.() != null;
    async function readPeople() {
        const home = host.getHomeChatRef?.();
        const raw = host.getCardRawSources?.();
        if (!raw || !home?.chatId) return [];
        const names = [...new Set((raw.boundBooks ?? []).map(b => b.name))];
        const key = JSON.stringify([storyChatKey(home), names]);
        const saved = store.getChatState(home.chatId)?.appData?.cardImport;
        if (cache?.key === key && cardMaterial(saved)) return cache.people;
        const imported = await readCardImport(host, raw);
        if (!sameStoryChat(home, host.getHomeChatRef?.())) return [];
        const { cardImport, storyPeople } = cardImportData(imported);
        if (saved?.fingerprint !== cardImport.fingerprint || saved.name !== cardImport.name || saved.avatar !== cardImport.avatar) await store.mutateChat(chat => {
            if (!kernel.isEnabled() || !sameStoryChat(home, host.getHomeChatRef?.())) return;
            const old = chat.appData?.storyPeople ?? [];
            const merged = new Map(old.map(person => [person.name, person]));
            for (const person of storyPeople) {
                const prior = merged.get(person.name);
                merged.set(person.name, { ...prior, ...person });
            }
            chat.appData = { ...chat.appData, cardImport, storyPeople: [...merged.values()] };
        }, home?.chatId);
        if (!sameStoryChat(home, host.getHomeChatRef?.()) || !kernel.isEnabled()) return [];
        await rememberStoryCardHolders(store, home, store.getChatState(home.chatId).appData);
        const people = imported.profiles;
        cache = { key, people };
        bus.emit('profile-deck:changed', {});
        return people;
    }

    async function refreshLife(lifeId) {
        const scope = rootStore.scoped(lifeId);
        const old = scope.getChatState()?.appData?.cardImport;
        if (!old?.avatar || !host.readCard) return;
        let raw;
        try { raw = await host.readCard(old.avatar); } catch { forgetCardMaterial(old); return; }
        if (!raw) { forgetCardMaterial(old); return; }
        const imported = await readCardImport(host, raw);
        if (!kernel.isEnabled() || rootStore.getLifeId() !== lifeId) return;
        const loaded = !!cardMaterial(old);
        const { cardImport, storyPeople: people } = cardImportData(imported);
        if (cardImport.fingerprint !== old.fingerprint) await scope.mutateChat(chat => {
            const previous = new Map((chat.appData.storyPeople ?? []).map(person => [person.name, person]));
            for (const person of people) previous.set(person.name, { ...previous.get(person.name), ...person });
            Object.assign(chat.appData, { cardImport, storyPeople: [...previous.values()] });
        });
        if (cardImport.fingerprint !== old.fingerprint || !loaded) bus.emit('profile-deck:changed', {});
        const profiles = contact => imported.profiles.filter(person => person.name === contact.name || person.aliases.includes(contact.name));
        const affected = Object.values(scope.getPhoneState().contacts).filter(contact => contact.cardAvatar === old.avatar
            || people.some(person => person.name === contact.name));
        if (!affected.some(contact => syncLorePersonas(structuredClone(contact), profiles(contact), clock.now()))) return;
        await scope.mutatePhone(phone => {
            for (const { id } of affected) if (phone.contacts[id]) syncLorePersonas(phone.contacts[id], profiles(phone.contacts[id]), clock.now());
        });
        bus.emit('profile-deck:changed', {});
    }

    async function fillOnce() {
        const lifeId = rootStore?.getLifeId();
        if (lifeId != null && kernel.isEnabled()) return refreshLife(lifeId);
        if (!kernel.isEnabled() || !inStory()) return;
        const home = host.getHomeChatRef?.();
        const due = c => c.kind !== 'group' && c.personaSource !== 'phone' && isContactHomeChat(c, home)
            && (c.loreAuto !== false || (c.profileDeck?.cards ?? []).some(card => card.loreOriginal !== undefined));
        const people = await readPeople();
        if (!people.length || !kernel.isEnabled() || !sameStoryChat(home, host.getHomeChatRef?.()) || !inStory()) return;
        const found = Object.values(store.getPhoneState().contacts).filter(due).flatMap(contact => {
            const names = [contact.name, ...(contact.aliases ?? [])];
            const matches = people.filter(person => names.includes(person.name) || person.aliases.some(alias => names.includes(alias)));
            return matches.length && syncLorePersonas(structuredClone(contact), matches, clock.now()) ? [[contact.id, matches]] : [];
        });
        if (!found.length) return;
        await store.mutatePhone(phone => {
            if (!kernel.isEnabled() || !sameStoryChat(home, host.getHomeChatRef?.())) return;
            for (const [id, matches] of found) if (phone.contacts[id] && due(phone.contacts[id])) syncLorePersonas(phone.contacts[id], matches, clock.now());
        });
        for (const [id] of found) { bus.emit('profile-deck:changed', { contactId: id }); bus.emit('contact:changed', { contactId: id, source: 'lore' }); }
    }
    function fill() {
        if (running) { again = true; return running; }
        running = (async () => {
            try { do { again = false; await fillOnce(); } while (again); } finally { running = null; }
        })();
        return running;
    }

    /** 本聊天整理时洗出来、还没处理的人。 */
    function savedPeople() {
        try { return store.getChatState(host.getChatId?.())?.appData?.storyPeople ?? []; } catch { return []; }
    }
    /** 整理设定后存下主要人物：世界书里写了姓名的用原文，其余用模型归纳的一句。 */
    async function remember(parsed, { except = [], expectedHome = host.getHomeChatRef?.() } = {}) {
        if (!inStory()) return 0;
        const home = expectedHome;
        if (!sameStoryChat(home, host.getHomeChatRef?.())) return 0;
        const lore = (await readPeople()).filter(looksLikePerson);
        const skip = new Set([...except, host.getUserName?.(), '我', '用户'].filter(Boolean));
        const next = new Map();
        for (const p of parsed) next.set(p.name, { name: p.name, aliases: p.aliases, brief: p.brief, text: String(p.text ?? '').slice(0, 240) });
        for (const p of lore) {
            const key = [...next.values()].find(o => o.name === p.name || p.aliases.includes(o.name) || o.aliases.includes(p.name))?.name ?? p.name;
            
            next.set(key, { ...next.get(key), name: p.name, aliases: p.aliases, brief: next.get(key)?.brief || '世界书里的人' });
            if (key !== p.name) { next.set(p.name, next.get(key)); next.delete(key); }
        }
        const people = [...next.values()].filter(p => !skip.has(p.name) && !p.aliases.some(a => skip.has(a))).slice(0, MAX_PEOPLE);
        if (!people.length || !sameStoryChat(home, host.getHomeChatRef?.())) return 0;
        const written = await store.mutateChat(s => {
            if (!sameStoryChat(home, host.getHomeChatRef?.())) return;
            const old = s.appData?.storyPeople ?? [];
            const merged = new Map(old.map(p => [p.name, p]));
            for (const p of people) merged.set(p.name, { ...p, ...(merged.get(p.name)?.dismissed && { dismissed: true }) });
            s.appData = { ...s.appData, storyPeople: [...merged.values()].slice(0, MAX_PEOPLE * 2) };
            return true;
        }, home.chatId);
        if (!written) return 0;
        bus.emit('contact:changed', { source: 'lore' });
        return people.length;
    }
    const dismiss = name => store.mutateChat(s => {
        s.appData = { ...s.appData, storyPeople: (s.appData?.storyPeople ?? []).map(p => (p.name === name ? { ...p, dismissed: true } : p)) };
    }, host.getChatId?.());

    return {
        fill, remember, dismiss, list: savedPeople,
        module: {
            id: 'lore-people',
            activate() {
                if (offs.length) return;
                const run = () => { fill().catch(error => logger.warn?.('[蓝图Live] 世界书人设没补上', error)); };
                const recheck = () => { recheckHolders().catch(error => logger.warn?.('[蓝图Live] 旧卡名没核对上', error)); };
                const fresh = () => { cache = null; run(); recheck(); };
                const t = host.eventTypes ?? {};
                for (const ev of [t.CHAT_CHANGED, t.WORLDINFO_UPDATED, t.WORLDINFO_SETTINGS_UPDATED].filter(Boolean)) offs.push(host.on(ev, fresh));
                offs.push(bus.on('contact:changed', run), bus.on('context:changed', fresh));
                run();
                recheck();
            },
            deactivate() { for (const off of offs) off?.(); offs = []; cache = null; },
            dispose() { this.deactivate(); },
        },
    };
}
