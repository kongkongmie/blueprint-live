import { setFace } from './avatar/state.js';
import { cardPersonProfile, dismissCardPerson, isHolderName, pendingCardPeople } from './card-contacts.js';
import { cardMaterial } from '../memory/card-import.js';
import { effectiveCardKind, matchesPerson } from '../memory/card-kind.js';
// api 子模块：联系人（建档 / 加好友 / 人设与城市）。全局层写入，跨卡同名联系人 id 防撞车。
import { baseId, currentHome, removeContact, switchSave } from '../storage/contact-saves.js';
import { safeImageSrc } from '../media/sanitize.js';
import { createContact, createThread, normalizeHomeChat } from '../storage/schema.js';
import { LiveError } from './errors.js';
import { isContactHomeChat, sameStoryChat } from './state-view.js';
import { storyChatKey } from './story-chat-key.js';
import { PHONE_WORLD_MODES, isPhoneOnly, newcomerWorld } from './contact-world.js';
import { makeId } from '../storage/schema.js';
import { storyPersonId } from '../memory/story-names.js';
import { putLorePersona, syncLorePersonas } from './lore-people.js';

function normalizeAvatarInput(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return '';
    const clean = safeImageSrc(s);
    if (!clean) throw new LiveError('rejected', '头像格式不支持，请使用本地图片、站内路径或 HTTPS 图片链接');
    return clean;
}

export function requireWritableFloor(ctx, expected) {
    ctx.kernel.guard();
    const st = ctx.floor.status();
    if (ctx.inStoryPhone?.() === false || !expected || !st.gated || st.readOnly || st.historical || st.generating
        || st.chatId !== expected.chatId || st.floorIndex !== expected.floorIndex || st.swipeId !== expected.swipeId) {
        throw new LiveError('rejected', '当前楼层或候选已变化，请回到最新楼重新操作');
    }
    return st;
}

export function requireContact(state, id) {
    const c = state.contacts[id];
    if (!c) throw new LiveError('unknown', `没有这个联系人：${id}`);
    return c;
}

/** 新联系人 id 的统一规则（任务 R）：名字哈希优先，被占了才走「名字@chatId」分支。建档入口与正文导入共用。 */
export function createContactIdFor({ store }) {
    return function contactIdFor(name, chatId = null) {
        const contacts = store.getPhoneState().contacts;
        const lifeId = store.getLifeId?.();
        const base = lifeId == null ? baseId(name) : baseId(`${lifeId}:${name}`);
        if (!contacts[base]) return base;
        const branch = baseId(`${name}@${chatId}`);
        let id = branch;
        for (let n = 1; contacts[id]; n++) id = `${branch}-${n}`;
        return id;
    };
}

export function createContactsApi(ctx) {
    const { host, store, clock, bus, getSettings, getComposedState, getBaseState } = ctx;
    const contactIdFor = createContactIdFor(ctx);
    function matchesHome(c, chatId, home) {
        return isContactHomeChat(c, home) && String(home.chatId) === String(chatId);
    }
    async function setFlag(id, key, enabled, note) { // 群聊没有自己的，note 说该去哪儿
        await store.mutatePhone(state => {
            if (state.threads[id]?.kind === 'group') throw new LiveError('rejected', note);
            requireContact(state, id)[key] = enabled === true;
        });
        bus.emit('contact:changed', { contactId: id });
    }
    function hasContactInCurrentChat(name, chatId = host.getChatId?.()) {
        const home = currentHome(host);
        return Object.values(getComposedState(chatId).contacts).some(c => c.name === name && matchesHome(c, chatId, home));
    }

    /** 备好一位新联系人，返回真正写进存档的那一步；一次加几位时在同一次保存里挨个写。 */
    function contactWriter(partial) {
        if (store.getLifeId() === 'brain' || partial.id === 'brain') throw new LiveError('rejected', '主脑有独立会话');
        const now = clock.now();
        const initial = (/[A-Za-z]/.exec(partial.name)?.[0] ?? '#').toUpperCase();
        const homeChat = partial.homeChat !== undefined ? normalizeHomeChat(partial.homeChat) : store.getLifeId() == null ? currentHome(host) : null;
        return state => {
            if (state.contacts[partial.id]) throw new LiveError('rejected', '已经是好友了');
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

    /** 候选人 → 建档要写的字段（人设、别名、世界设定）。 */
    function pendingContact(cand, view = getComposedState()) {
        const defaultHome = store.getLifeId() == null ? currentHome(host) : null;
        const homeChat = defaultHome ? { ...defaultHome, avatar: cand.avatarFile || (defaultHome.isGroup ? '' : defaultHome.avatar) || '' } : undefined;
        const lore = {};
        const { worldCards, cardImport, worldPersonaOnly } = view.appData ?? {};
        if (cand.npc && cardKind(view) === 'world' && !worldCards?.length && !worldPersonaOnly) throw new LiveError('rejected', '请先整理这张世界卡');
        const { fieldText, profiles } = cardPersonProfile(cardMaterial(cardImport), cand, cardKind(view));
        if (cand.npc && (fieldText || (!profiles.length && cand.personaCard))) {
            putLorePersona(lore, { text: fieldText || cand.personaCard, sources: cand.sources, fromCard: !!fieldText }, clock.now());
        }
        if (cand.npc && profiles.length) syncLorePersonas(lore, profiles, clock.now());
        if (cand.npc && worldCards?.length) {
            lore.profileDeck ??= { version: 1, cards: [] };
            lore.profileDeck.cards.push(...structuredClone(worldCards));
        }
        if (cand.npc && store.getLifeId() != null && host.lifeMeet && cardImport?.avatar) Object.assign(lore, { cardAvatar: cardImport.avatar, cardOriginName: cardImport.name });
        return { id: cand.id, name: cand.name, ...(cand.aliases?.length && { aliases: cand.aliases }), source: cand.source, personaCard: cand.personaCard, ...lore, ...(homeChat ? { homeChat } : {}) };
    }

    const cardKind = (view = getComposedState()) => effectiveCardKind(view.appData);
    const api = {
        findCurrentCardContact(raw = host.getCardRawSources?.()) {
            const chatId = host.getChatId?.();
            if (!raw?.charName || chatId == null) return null;
            const home = currentHome(host);
            const matches = Object.values(getBaseState(chatId).contacts)
                .filter(c => c.source !== 'story_anchor' && c.name === raw.charName && matchesHome(c, chatId, home));
            return matches[0] ?? null;
        },
        async ensureCurrentCardContact() {
            ctx.kernel.guard();
            if (store.getLifeId() != null) return null;
            const chatId = host.getChatId?.();
            const raw = host.getCardRawSources?.();
            if (!raw?.charName || chatId == null) return null;
            const existing = api.findCurrentCardContact(raw);
            if (existing) return existing;
            const id = contactIdFor(raw.charName, chatId);
            const ref = currentHome(host);
            const home = normalizeHomeChat({ ...ref, chatId, avatar: raw.avatar || ref?.avatar, charName: raw.charName, isGroup: raw.isGroup ?? ref?.isGroup });
            const rows = host.getChat?.();
            const out = await store.mutatePhone(state => {
                ctx.kernel.guard();
                const current = currentHome(host);
                if (!sameStoryChat(current, home) && (home?.avatar || home?.isGroup || current?.avatar
                    || current?.isGroup || host.getChat?.() !== rows || host.getChatId?.() !== chatId)) return null;
                const saved = state.contacts[id];
                if (sameStoryChat(saved?.homeChat, home)) return structuredClone(saved);
                if (saved) return null;
                state.contacts[id] = createContact({
                    id, name: raw.charName, source: 'main_card', homeChat: home, addedAt: clock.now(),
                    worldImportHolder: isHolderName(getComposedState(), raw.charName),
                    personaCard: raw.fields?.find(field => field.id === 'char_desc')?.content ?? '',
                });
                state.threads[id] ??= createThread(id);
                return structuredClone(state.contacts[id]);
            });
            if (out) bus.emit('contact:changed', { contactId: out.id });
            return out;
        },
        getContacts: () => Object.values(getComposedState().contacts),
        getContact: id => getComposedState().contacts[id] ?? null,
        isContactInCurrentChat(contactId) {
            const c = getComposedState().contacts[contactId];
            return c ? isContactHomeChat(c, currentHome(host)) : true;
        },
        /** 建档 / 更新。联系人 id 稳定，见 数据契约 2.3；全局层保存。 */
        async upsertContact(partial) {
            if (store.getLifeId() === 'brain' || partial.id === 'brain') throw new LiveError('rejected', '请在主脑资料中修改');
            const now = clock.now();
            const defaultHome = store.getLifeId() == null ? currentHome(host) : null;
            return store.mutatePhone(state => {
                const existing = state.contacts[partial.id];
                const homeChat = partial.homeChat !== undefined
                    ? normalizeHomeChat(partial.homeChat)
                    : (existing?.homeChat ?? defaultHome);
                if (existing) switchSave(state, partial.id, homeChat);
                state.contacts[partial.id] = existing
                    ? { ...existing, ...partial, homeChat }
                    : createContact({ addedAt: now, ...partial, homeChat });
                if (!state.threads[partial.id]) state.threads[partial.id] = createThread(partial.id);
                return structuredClone(state.contacts[partial.id]);
            });
        },
        /** 加好友候选：当前正文里已认识的角色（主卡 / 群成员），当前聊天尚未加过的才列出。主角色不受「只加认识的人」限制。 */
        getPendingFriends() {
            const curChatId = host.getChatId?.();
            const inLife = store.getLifeId() != null;
            const view = getComposedState(curChatId);
            const main = (inLife ? [] : (host.getStoryCharacters?.() ?? []))
                .filter(ch => !isHolderName(view, ch.name) && !hasContactInCurrentChat(ch.name, curChatId))
                .map(ch => ({ id: contactIdFor(ch.name, curChatId), name: ch.name, source: 'main_card', known: true, avatarFile: String(ch.avatar ?? ''), avatarUrl: safeImageSrc(host.getCharAvatar?.(ch.name, ch.avatar) ?? ''), personaCard: ch.description }));
            const known = [...main.map(m => m.name), ...Object.values(view.contacts).filter(c => inLife || isContactHomeChat(c, curChatId)).flatMap(c => [c.name, c.remark, ...(c.aliases ?? [])])];
            const names = view.appData?.storyNames ?? {};
            const gated = !inLife && ctx.floor?.status().gated;
            return [...main, ...pendingCardPeople(view.appData).filter(p => !p.dismissed && !isHolderName(view, p.name)
                && !known.some(name => name && matchesPerson(name, p)) && names[p.name]?.as !== 'nick')
                .map(p => ({ ...p, id: gated ? storyPersonId(storyChatKey(currentHome(host)), p.name) : contactIdFor(p.name, curChatId), source: 'story_anchor', known: true, avatarFile: '', avatarUrl: '', npc: true }))];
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
            const knownPerson = api.getPendingFriends().find(p => p.cardPerson && matchesPerson(name, p));
            if (knownPerson) return api.addContactFromPending(knownPerson.id);
            const curChatId = host.getChatId?.();
            if (hasContactInCurrentChat(name, curChatId)) throw new LiveError('rejected', '已经是好友了');
            const main = (host.getStoryCharacters?.() ?? []).find(ch => ch.name === name);
            const met = !!main || (host.getChat?.() ?? []).some(m => m && !m.is_system && (m.name === name || String(m.mes ?? '').includes(name)));
            if (getSettings().rules.onlyAddMetInStory && !met) throw new LiveError('rejected', `正文里还没有出现过「${name}」，暂时加不了（可在设置里关掉这条限制）`);
            return addContact({ id: contactIdFor(name, curChatId), name, source: main ? 'main_card' : 'story_anchor', personaCard: main?.description ?? '', storyRecognized: met });
        },
        getContactAvatar(contactId, { defaultOnly = false } = {}) {
            const c = getComposedState().contacts[contactId];
            if (!c) return '';
            if (c.avatar && !defaultOnly) {
                const custom = safeImageSrc(c.avatar);
                if (custom) return custom;
            }
            // 剧情 NPC 共享主聊天引用，不能把主角的卡图当成每位 NPC 的头像。
            const ownCard = c.homeChat?.charName === c.name || (!c.homeChat?.charName && c.source === 'main_card');
            return safeImageSrc(host.getCharAvatar?.(c.name, ownCard ? c.homeChat?.avatar : '') ?? '');
        },
        setPerspective: (id, enabled) => setFlag(id, 'perspective', enabled, '透视只用于私聊'),
        setBilingual: (id, enabled) => setFlag(id, 'bilingual', enabled, '请到成员的聊天信息里开'),
        async setPinned(id, pinned, expectedFloor = ctx.floor?.status()) {
            const life = store.getLifeId();
            const group = life == null && getComposedState().contacts[id]?.source === 'floor_group';
            const write = group ? store.mutateChat : store.mutatePhone;
            await write(state => {
                ctx.kernel.guard();
                if (life !== store.getLifeId() || id === 'brain') throw new LiveError('rejected', '请回到原来的聊天');
                if (life == null) {
                    const floor = ctx.floor.status();
                    if (expectedFloor?.gated || floor.gated) requireWritableFloor(ctx, expectedFloor);
                    else if (floor.generating || floor.historical || floor.unsupportedGroup) throw new LiveError('rejected', '现在只能看，不能改');
                }
                if (group) {
                    const pins = state.appData.floorGroupPins ??= {};
                    if (pinned) pins[id] = true;
                    else delete pins[id];
                } else requireContact(state, id).pinned = !!pinned;
            });
            bus.emit('contact:changed', { contactId: id });
        },
        async updateContactNote(id, { bio, remark, avatar, signature, expectedFloor } = {}) {
            if (avatar !== undefined && ctx.floorGate?.(id)) {
                if (expectedFloor) requireWritableFloor(ctx, expectedFloor);
                if (avatar !== getComposedState().contacts[id]?.avatar) await ctx.floor.setAvatar(id, normalizeAvatarInput(avatar));
                avatar = undefined;
            }
            const out = await store.mutatePhone(state => {
                if (expectedFloor) requireWritableFloor(ctx, expectedFloor);
                const c = requireContact(state, id);
                c.profileUpdatedAt = clock.now();
                if (bio !== undefined) { c.personaCard = String(bio); c.loreAuto = false; }
                if (remark !== undefined) c.remark = String(remark).trim().slice(0, 24);
                if (signature !== undefined) c.signature = String(signature).trim().slice(0, 80);
                if (avatar !== undefined && avatar !== getComposedState().contacts[id]?.avatar) setFace(c, normalizeAvatarInput(avatar), clock.now());
                return structuredClone(c);
            });
            bus.emit('contact:changed', { contactId: id });
            return out;
        },
        /** 新建纯手机好友：不依赖酒馆角色卡、不绑任何正文；人设 / 口吻不设字数上限。 */
        async createPhoneContact({ name, persona = '', chatVoice = '', worldMode, routineEnabled, city = '', remark = '', avatar = '', linkStory = true } = {}) {
            const fresh = newcomerWorld(store.getLifeId() == null ? null : store.getChatState());
            worldMode ??= fresh.worldMode;
            routineEnabled ??= fresh.routineEnabled;
            const cleanName = String(name ?? '').trim();
            if (!cleanName) throw new LiveError('rejected', '名字不能为空');
            if (!PHONE_WORLD_MODES.includes(worldMode)) throw new LiveError('rejected', '手机好友可以「跟现实同步」或「自定义时间」');
            const now = clock.now();
            const id = makeId('cp', now); // 不走名字哈希，和同名角色卡永不撞 id
            return addContact({
                id, name: cleanName, remark: String(remark ?? '').trim(), source: 'phone', personaSource: 'phone', homeChat: null,
                avatar: avatar ? normalizeAvatarInput(avatar) : '',
                personaCard: String(persona ?? ''), chatVoice: String(chatVoice ?? ''), worldMode, routineEnabled: !!routineEnabled,
                calendarAnchor: null, city: String(city ?? '').trim(), ...(city ? { citySource: 'manual' } : {}), storyRecognized: false,
                // 用户在这个对话里亲手建的：正文里同名 NPC 的手机消息（正则 21）归它；别的对话不吞（见 api-story-import）
                ...(linkStory && storyChatKey(currentHome(host)) ? { storyChats: [storyChatKey(currentHome(host))] } : {}),
            });
        },
        /** 删除联系人存档。只在人生里能删：剧情手机里的人跟着角色卡走。TA 发过的动态留着，酒馆里的专属聊天也不动。 */
        async deleteContact(id, { confirm = false } = {}) {
            const lifeId = store.getLifeId();
            if (confirm !== true) throw new LiveError('rejected', '删除联系人需要明确确认');
            if (lifeId == null) throw new LiveError('rejected', '剧情手机里的人跟着角色卡走，不能单独删除');
            const phone = store.getPhoneState();
            if (requireContact(phone, id).isBrain) throw new LiveError('rejected', '主脑一直都在，删不掉');
            const meeting = await ctx.lifeMeet?.status?.();
            if (meeting?.contactId === id && meeting.lifeId === lifeId && meeting.phase !== 'idle') throw new LiveError('rejected', '和 TA 的线下模式还没散场，先散场再删');
            await ctx.cadence.drop(id, new Error('联系人已删除'));
            await store.mutateSettings(settings => {
                const life = settings.lives[lifeId];
                const contact = life?.phone.contacts[id];
                if (!contact) return;
                const { phone, chat } = life;
                if (contact.source === 'story_anchor') dismissCardPerson(chat.appData, contact);
                removeContact(phone, id);
                delete chat.meetings?.[id];
                delete chat.feed?.alts?.[id];
                delete life.dedicatedChats?.[id];
            });
            bus.emit('contact:changed', { contactId: id, deleted: true });
        },
        /** 改人设 / 网聊口吻（两种联系人都可以；不设上限）。 */
        async updateContactPersona(id, { persona, chatVoice, avatar } = {}) {
            const out = await store.mutatePhone(state => {
                const c = requireContact(state, id);
                c.profileUpdatedAt = clock.now();
                if (persona !== undefined) { c.personaCard = String(persona ?? ''); c.loreAuto = false; }
                if (chatVoice !== undefined) c.chatVoice = String(chatVoice ?? '');
                if (avatar !== undefined && avatar !== getComposedState().contacts[id]?.avatar) setFace(c, normalizeAvatarInput(avatar), clock.now());
                return structuredClone(c);
            });
            bus.emit('contact:changed', { contactId: id });
            return out;
        },
        /** 纯手机好友的世界模式 / 作息（挂在联系人身上；不需要打开任何聊天）。 */
        async updateContactWorld(id, { worldMode, routineEnabled } = {}) {
            const out = await store.mutatePhone(state => {
                const c = requireContact(state, id);
                if (!isPhoneOnly(c)) throw new LiveError('rejected', '角色卡好友跟随所在正文的模式，请在那个聊天里改');
                if (c.isBrain && worldMode !== undefined && worldMode !== 'parallel') throw new LiveError('rejected', '主脑只使用现实时间');
                if (worldMode !== undefined) {
                    if (!PHONE_WORLD_MODES.includes(worldMode)) throw new LiveError('rejected', '手机好友可以「跟现实同步」或「自定义时间」');
                    c.worldMode = worldMode;
                }
                if (routineEnabled !== undefined) c.routineEnabled = !!routineEnabled;
                return structuredClone(c);
            });
            ctx.scheduler?.syncHeartbeat?.();
            bus.emit('contact:changed', { contactId: id });
            bus.emit('world:changed', { contactId: id, worldMode: out.worldMode, routineEnabled: out.routineEnabled });
            return out;
        },
        /** 导出纯手机好友（人设分享用）：只含设定，不含聊天记录。 */
        exportPhoneContact(id) {
            const c = getComposedState().contacts[id];
            if (!c || !isPhoneOnly(c)) throw new LiveError('rejected', '只能导出纯手机好友');
            return { kind: 'blueprint-live-phone-contact', version: 1, name: c.name, remark: c.remark ?? '', persona: c.personaCard ?? '', chatVoice: c.chatVoice ?? '', worldMode: c.worldMode ?? 'co_world', city: c.city ?? '' };
        },
        async importPhoneContact(bundle) {
            if (!bundle || bundle.kind !== 'blueprint-live-phone-contact') throw new LiveError('rejected', '不是蓝图 Live 的手机好友文件');
            return api.createPhoneContact({
                name: bundle.name, remark: bundle.remark, persona: bundle.persona, chatVoice: bundle.chatVoice,
                worldMode: PHONE_WORLD_MODES.includes(bundle.worldMode) ? bundle.worldMode : 'co_world', city: bundle.city, linkStory: false,
            });
        },
        async setContactCity(contactId, { city, timezone } = {}) {
            const cleanCity = city !== undefined ? String(city ?? '').trim().slice(0, 40) : undefined;
            const res = await store.mutatePhone(p => {
                const c = requireContact(p, contactId);
                c.profileUpdatedAt = clock.now();
                if (cleanCity !== undefined) {
                    if (c.city !== cleanCity) {
                        delete c.cityType;
                        delete c.climateCity;
                        delete c.manualWeather;
                    }
                    c.city = cleanCity;
                    c.citySource = 'manual';
                }
                if (timezone !== undefined) c.timezone = String(timezone || '').trim();
                return structuredClone(c);
            });
            bus.emit('contact:changed', { contactId });
            return res;
        },
    };
    return api;
}
