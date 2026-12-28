// 加好友：候选名单、按名字加、一次加几位。人设按卡共用，通讯录按开局分开：
// 同一张卡的其他开局里加过的人也列进候选，加进来只开一份空进度，不建重复联系人（见 storage/contact-saves.js）。
import { cardPersonProfile, dismissCardPerson, isHolderName, pendingCardPeople } from './card-contacts.js';
import { cardMaterial } from '../memory/card-import.js';
import { effectiveCardKind, matchesPerson } from '../memory/card-kind.js';
import { awayPeople, baseId, currentHome, findAway, isAway, isKnownPerson, joinSave } from '../storage/contact-saves.js';
import { createContact, createThread, normalizeHomeChat } from '../storage/schema.js';
import { safeImageSrc } from '../media/sanitize.js';
import { storyPersonId } from '../memory/story-names.js';
import { LiveError } from './errors.js';
import { putLorePersona, syncLorePersonas } from './lore-people.js';
import { isContactHomeChat } from './state-view.js';
import { storyChatKey } from './story-chat-key.js';
import { netCards } from './dossier/resolve.js';
import { normalizeDossier } from './dossier/schema.js';

/** 联系人 id 的统一规则：同卡其他开局里有这个人就用 TA 的；否则名字哈希优先，被占了才走「名字@chatId」分支。建档入口与正文导入共用。 */
export function createContactIdFor({ host, store }) {
    return function contactIdFor(name, chatId = null) {
        const phone = store.getPhoneState(), { contacts } = phone;
        const lifeId = store.getLifeId?.();
        const known = lifeId == null && findAway(phone, currentHome(host), name);
        if (known) return known.id;
        const base = lifeId == null ? baseId(name) : baseId(`${lifeId}:${name}`);
        if (!contacts[base]) return base;
        const branch = baseId(`${name}@${chatId}`);
        let id = branch;
        for (let n = 1; contacts[id]; n++) id = `${branch}-${n}`;
        return id;
    };
}

export function createContactCandidates(ctx) {
    const { host, store, clock, bus, getSettings, getComposedState } = ctx;
    const contactIdFor = createContactIdFor(ctx);
    const storyHome = () => store.getLifeId() == null ? currentHome(host) : null;
    const cardKind = view => effectiveCardKind(view.appData);

    function hasContactInCurrentChat(name, chatId = host.getChatId?.()) {
        const home = currentHome(host);
        return Object.values(getComposedState(chatId).contacts)
            .some(c => c.name === name && isContactHomeChat(c, home) && String(home.chatId) === String(chatId));
    }

    /** 备好一位新联系人，返回真正写进存档的那一步；一次加几位时在同一次保存里挨个写。 */
    function contactWriter(partial) {
        if (store.getLifeId() === 'brain' || partial.id === 'brain') throw new LiveError('rejected', '主脑有独立会话');
        const now = clock.now(), home = storyHome();
        const initial = (/[A-Za-z]/.exec(partial.name)?.[0] ?? '#').toUpperCase();
        const homeChat = partial.homeChat !== undefined ? normalizeHomeChat(partial.homeChat) : home;
        return state => {
            const known = state.contacts[partial.id];
            if (known && home && isAway(known, home)) return structuredClone(joinSave(state, partial.id, home));
            if (known) throw new LiveError('rejected', '已经是好友了');
            state.contacts[partial.id] = createContact({ initial, addedAt: now, storyRecognized: true, ...partial, homeChat });
            state.threads[partial.id] ??= createThread(partial.id);
            return structuredClone(state.contacts[partial.id]);
        };
    }
    async function addContact(partial) {
        const out = await store.mutatePhone(contactWriter(partial));
        bus.emit('contact:changed', { contactId: out.id });
        return out;
    }

    /** 整理过的卡，人设用照抄下来的原文。 */
    function withCore(person, phone, appData, home) {
        const net = appData?.dossiers?.[person.netId || (home ? 'main' : '')];
        const cards = netCards({ phone, appData, contact: { homeChat: home, netId: person.netId }, dossier: normalizeDossier(net) });
        const core = cards.flatMap(card => card.people).find(row => row.core && matchesPerson(person.name, row))?.core;
        return core ? { ...person, personaCard: core, core } : person;
    }

    /** 候选人 → 建档要写的字段（人设、别名、世界设定）。其他开局里已有的人，人设不重写。 */
    function pendingContact(cand, view = getComposedState()) {
        if (cand.saved) return { id: cand.id, name: cand.name };
        const defaultHome = storyHome();
        const homeChat = defaultHome ? { ...defaultHome, avatar: cand.avatarFile || (defaultHome.isGroup ? '' : defaultHome.avatar) || '' } : undefined;
        const lore = {};
        const { worldCards, cardImport, worldPersonaOnly } = view.appData ?? {};
        if (cand.npc && cardKind(view) === 'world' && !worldCards?.length && !worldPersonaOnly) throw new LiveError('rejected', '请先整理这张世界卡');
        const ownMaterial = !cand.netId || view.appData?.dossiers?.[cand.netId]?.cardKeys?.includes(cardImport?.avatar);
        const { fieldText, profiles } = cardPersonProfile(ownMaterial ? cardMaterial(cardImport) : null, cand, cardKind(view));
        if (cand.core) {
            putLorePersona(lore, { text: cand.core, sources: cand.sources, fromCard: true }, clock.now());
            lore.loreAuto = false; // 世界书再变也不盖掉整理好的
        } else if (cand.npc && (fieldText || (!profiles.length && cand.personaCard))) {
            putLorePersona(lore, { text: fieldText || cand.personaCard, sources: cand.sources, fromCard: !!fieldText }, clock.now());
        }
        if (cand.npc && !cand.core && profiles.length) syncLorePersonas(lore, profiles, clock.now());
        if (cand.npc && ownMaterial && worldCards?.length) {
            lore.profileDeck ??= { version: 1, cards: [] };
            lore.profileDeck.cards.push(...structuredClone(worldCards));
        }
        if (cand.npc && store.getLifeId() != null && host.lifeMeet) {
            const files = view.appData?.dossiers?.[cand.netId]?.cardKeys ?? [];
            const chosen = files.find(key => view.cardFiles?.[key]?.people?.some(row => matchesPerson(cand.name, row))) || files[0] || (!cand.netId && cardImport?.avatar);
            if (chosen) Object.assign(lore, { cardAvatar: chosen, cardOriginName: view.cardFiles?.[chosen]?.name || cardImport?.name || '' });
        }
        return { id: cand.id, name: cand.name, ...(cand.aliases?.length && { aliases: cand.aliases }), source: cand.source, personaCard: cand.personaCard, ...(cand.netId && { netId: cand.netId }), ...lore, ...(homeChat ? { homeChat } : {}) };
    }

    const api = {
        /** 加好友候选：当前正文里已认识的角色（主卡 / 群成员）、卡里和剧情里的人、同卡其他开局里加过的人（saved）。这个开局尚未加过的才列出。主角色不受「只加认识的人」限制。 */
        getPendingFriends() {
            const curChatId = host.getChatId?.();
            const inLife = store.getLifeId() != null;
            const view = getComposedState(curChatId), home = storyHome(), phone = store.getPhoneState();
            const main = (inLife ? [] : (host.getStoryCharacters?.() ?? []))
                .filter(ch => !isHolderName(view, ch.name) && !hasContactInCurrentChat(ch.name, curChatId))
                .map(ch => ({ id: contactIdFor(ch.name, curChatId), name: ch.name, source: 'main_card', known: true, avatarFile: String(ch.avatar ?? ''), avatarUrl: safeImageSrc(host.getCharAvatar?.(ch.name, ch.avatar) ?? ''), personaCard: ch.description }));
            const known = [...main, ...Object.values(view.contacts).filter(c => inLife || isContactHomeChat(c, curChatId))];
            const isKnown = person => known.some(c => (!inLife || (c.netId || '') === (person.netId || '')) && [c.name, c.remark, ...(c.aliases ?? [])].some(name => name && matchesPerson(name, person)));
            const names = view.appData?.storyNames ?? {};
            const gated = !inLife && ctx.floor?.status().gated;
            const people = pendingCardPeople(view.appData).map(person => withCore(person, phone, view.appData, home));
            const savedFields = c => ({ id: c.id, saved: true, avatarUrl: safeImageSrc(c.avatar) || '', personaCard: c.personaCard });
            const fromCard = people.filter(p => !p.dismissed && !isHolderName(view, p.name) && !isKnown(p) && names[p.name]?.as !== 'nick')
                .map(p => {
                    const away = home && findAway(phone, home, p.name, p.aliases);
                    return { ...p, id: gated ? storyPersonId(storyChatKey(currentHome(host)), p.name) : contactIdFor(inLife && p.netId ? p.name + '@' + p.netId : p.name, curChatId), source: 'story_anchor', known: true, avatarFile: '', avatarUrl: '', npc: true, ...(away && savedFields(away)) };
                });
            // 路人只属于收进 TA 的那个开局，不往别处推
            const others = !home ? [] : awayPeople(phone, home).filter(c => isKnownPerson(c) && !c.worldImportHolder && !isHolderName(view, c.name) && !isKnown(c)
                && ![...main, ...fromCard].some(p => p.id === c.id) && !people.some(p => p.dismissed && matchesPerson(c.name, p)) && names[c.name]?.as !== 'nick')
                .map(c => ({ name: c.name, aliases: c.aliases ?? [], brief: '其他开局里的人', source: c.source, known: true, avatarFile: '', npc: true, ...savedFields(c) }));
            return [...main, ...fromCard, ...others];
        },
        /** 灰头像里不想加的人：以后不再列出。 */
        async dismissPendingFriend(candidateId) {
            ctx.kernel.guard();
            const cand = api.getPendingFriends().find(c => c.id === candidateId && c.npc);
            if (!cand) throw new LiveError('rejected', '这位已经不在名单里了');
            await store.mutateChat(chat => dismissCardPerson(chat.appData, cand));
            bus.emit('contact:changed', {});
        },
        async addContactFromPending(candidateId) {
            const cand = api.getPendingFriends().find(c => c.id === candidateId);
            if (!cand) throw new LiveError('rejected', '这位朋友已经加过了，或不在当前正文里');
            return addContact(pendingContact(cand));
        },
        /** 一次加几位，合成一次保存。谁没加上就跳过谁；存盘失败时整批都没加，直接抛错。 */
        async addContactsFromPending(candidateIds) {
            ctx.kernel.guard();
            const waiting = new Map(api.getPendingFriends().map(cand => [cand.id, cand])), view = getComposedState();
            const missed = [], writers = [], skipped = [];
            for (const id of new Set(candidateIds)) {
                try {
                    if (!waiting.has(id)) throw new LiveError('rejected', '这位朋友已经加过了，或不在当前正文里');
                    writers.push([id, contactWriter(pendingContact(waiting.get(id), view))]);
                } catch (error) { missed.push([id, error]); }
            }
            const added = !writers.length ? [] : await store.mutatePhone(state => {
                skipped.length = 0; // 同一批里别的修改出错时，这一步会重放
                return writers.flatMap(([id, write]) => {
                    try { return [write(state)]; } catch (error) { skipped.push([id, error]); return []; }
                });
            });
            if (added.length) bus.emit('contact:changed', {});
            return { added, failed: [...missed, ...skipped].map(([id, error]) => ({ id, name: waiting.get(id)?.name ?? '', message: error.message })) };
        },
        /** 手输名字加好友：「只能加正文里认识了的人」开着时，名字必须在正文楼层里出现过。 */
        async addContactByName(rawName) {
            const name = String(rawName ?? '').trim();
            if (!name) throw new LiveError('rejected', '名字不能为空');
            if (name.length > 24) throw new LiveError('rejected', '名字太长了');
            if (isHolderName(getComposedState(), name)) throw new LiveError('rejected', '这是卡名，请选择卡里的角色');
            const knownPerson = api.getPendingFriends().find(p => (p.cardPerson || p.saved) && matchesPerson(name, p));
            if (knownPerson) return api.addContactFromPending(knownPerson.id);
            const curChatId = host.getChatId?.();
            if (hasContactInCurrentChat(name, curChatId)) throw new LiveError('rejected', '已经是好友了');
            const main = (host.getStoryCharacters?.() ?? []).find(ch => ch.name === name);
            const met = !!main || (host.getChat?.() ?? []).some(m => m && !m.is_system && (m.name === name || String(m.mes ?? '').includes(name)));
            if (getSettings().rules.onlyAddMetInStory && !met) throw new LiveError('rejected', `正文里还没有出现过「${name}」，暂时加不了（可在设置里关掉这条限制）`);
            return addContact({ id: contactIdFor(name, curChatId), name, source: main ? 'main_card' : 'story_anchor', personaCard: main?.description ?? '', storyRecognized: met });
        },
    };
    return { api, addContact, contactIdFor };
}
