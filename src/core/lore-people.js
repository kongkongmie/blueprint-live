// 从世界书认人：没人设的正文联系人自动补上「姓名：TA」那条；整理设定时把主要人物存成「还没加上」的灰头像。
// 只管正文手机（store 是 store.story）。只读当前角色卡挂着、聊天绑定和全局启用的世界书；停用的条目不看。补过的人设随世界书更新，用户动过手就不再碰。
import { loreProfile, looksLikePerson, lorePeople } from '../memory/lore-people.js';
import { normalizeCard, normalizeProfileDeck } from '../memory/card-cleaner.js';
import { isContactHomeChat } from './state-view.js';

const MAX_PEOPLE = 40;
const personaOf = c => String(c.personaCard ?? '').trim() || (c.profileDeck?.cards ?? []).some(card => card.kind === 'persona' && String(card.content ?? '').trim());

/** 把世界书原文放进人设卡；来源写在卡上。 */
import { sameStoryChat, storyChatKey } from './story-chat-key.js';

export function putLorePersona(contact, { text, sources = [] }, now) {
    const deck = normalizeProfileDeck(contact.profileDeck);
    const card = normalizeCard({ id: 'card-persona', kind: 'persona', title: '人设 · 来自世界书', content: text, copyMode: 'verbatim', sources, updatedAt: now }, now);
    const at = deck.cards.findIndex(c => c.id === card.id);
    if (at >= 0) deck.cards[at] = card; else deck.cards.unshift(card);
    Object.assign(contact, { profileDeck: deck, personaCard: text, loreAuto: true });
}

export function createLorePeople(ctx) {
    const { host, store, kernel, clock, bus, logger = console } = ctx;
    let offs = [], cache = null, running = null, again = false;

    const inStory = () => ctx.isStoryChat() && host.getChatId?.() != null;
    async function readPeople() {
        const home = host.getHomeChatRef?.();
        const raw = host.getCardRawSources?.();
        if (!raw || typeof host.readWorldBook !== 'function') return [];
        const names = [...new Set((raw.boundBooks ?? []).map(b => b.name))];
        const key = JSON.stringify([storyChatKey(home), names]);
        if (cache?.key === key) return cache.people;
        const books = await Promise.all(names.map(name => host.readWorldBook(name).catch(() => ({ entries: [] }))));
        const people = lorePeople(books.flatMap((book, i) => (book?.entries ?? []).map(e => ({ ...e, book: e.book ?? names[i] }))));
        if (!sameStoryChat(home, host.getHomeChatRef?.())) return [];
        cache = { key, people };
        return people;
    }

    async function fillOnce() {
        if (!kernel.isEnabled() || !inStory()) return;
        const home = host.getHomeChatRef?.();
        const due = c => c.kind !== 'group' && c.personaSource !== 'phone' && isContactHomeChat(c, home)
            && (c.loreAuto === true || (c.loreAuto === undefined && !personaOf(c)));
        if (!Object.values(store.getPhoneState().contacts).some(due)) return;
        const people = await readPeople();
        if (!people.length || !kernel.isEnabled() || !sameStoryChat(home, host.getHomeChatRef?.()) || !inStory()) return;
        const extra = savedPeople();
        const found = Object.values(store.getPhoneState().contacts).filter(due).flatMap(c => {
            const profile = loreProfile(people, [c.name, c.remark, ...(c.aliases ?? [])]);
            const brief = !profile && c.loreAuto === undefined && extra.find(p => p.name === c.name && p.text);
            const next = profile ?? (brief ? { text: brief.text } : null);
            return next && next.text !== c.personaCard ? [[c.id, next]] : [];
        });
        if (!found.length) return;
        await store.mutatePhone(phone => {
            if (!sameStoryChat(home, host.getHomeChatRef?.())) return;
            for (const [id, profile] of found) if (phone.contacts[id] && due(phone.contacts[id])) putLorePersona(phone.contacts[id], profile, clock.now());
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
    async function remember(parsed, { except = [] } = {}) {
        if (!inStory()) return 0;
        const home = host.getHomeChatRef?.();
        const lore = (await readPeople()).filter(looksLikePerson);
        const skip = new Set([...except, host.getUserName?.(), '我', '用户'].filter(Boolean));
        const next = new Map();
        for (const p of parsed) next.set(p.name, { name: p.name, aliases: p.aliases, brief: p.brief, text: p.text });
        for (const p of lore) {
            const key = [...next.values()].find(o => o.name === p.name || p.aliases.includes(o.name) || o.aliases.includes(p.name))?.name ?? p.name;
            const profile = loreProfile(lore, [p.name]);
            next.set(key, { ...next.get(key), name: p.name, aliases: p.aliases, brief: next.get(key)?.brief || '世界书里的人', text: profile.text, sources: profile.sources });
            if (key !== p.name) { next.set(p.name, next.get(key)); next.delete(key); }
        }
        const people = [...next.values()].filter(p => !skip.has(p.name) && !p.aliases.some(a => skip.has(a))).slice(0, MAX_PEOPLE);
        if (!people.length || !sameStoryChat(home, host.getHomeChatRef?.())) return 0;
        await store.mutateChat(s => {
            if (!sameStoryChat(home, host.getHomeChatRef?.())) return;
            const old = s.appData?.storyPeople ?? [];
            const merged = new Map(old.map(p => [p.name, p]));
            for (const p of people) merged.set(p.name, { ...p, ...(merged.get(p.name)?.dismissed && { dismissed: true }) });
            s.appData = { ...s.appData, storyPeople: [...merged.values()].slice(0, MAX_PEOPLE * 2) };
        }, home.chatId);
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
                const fresh = () => { cache = null; run(); };
                const t = host.eventTypes ?? {};
                for (const ev of [t.CHAT_CHANGED, t.WORLDINFO_UPDATED, t.WORLDINFO_SETTINGS_UPDATED].filter(Boolean)) offs.push(host.on(ev, fresh));
                offs.push(bus.on('contact:changed', run));
                run();
            },
            deactivate() { for (const off of offs) off?.(); offs = []; cache = null; },
            dispose() { this.deactivate(); },
        },
    };
}
