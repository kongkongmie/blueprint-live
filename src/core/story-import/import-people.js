import { myNet } from '../net-name.js';
import { isHolderName } from '../card-contacts.js';
import { sameStoryChat, storyChatKey } from '../story-chat-key.js';
import { FLOOR_KEY } from '../../storage/floor-replay.js';
import { mergedPeople, resolveStoryNames, storyPersonId } from '../../memory/story-names.js';
import { currentHome, findAway, joinSave, leaveSave } from '../../storage/contact-saves.js';
import { createContact, createThread } from '../../storage/schema.js';
import { requireWritableFloor } from '../api-contacts.js';
import { isContactHomeChat, isStoryLinkedPhone } from '../state-view.js';

export function createImportPeople(context) {
    const { ctx, host, store, clock, bus, getComposedState } = context;

    /** 正文手机消息的可匹配联系人：属于本正文的，或用户在本对话里建 / 确认过的纯手机好友。 */
    const visibleIn = chatId => {
        const home = host.getHomeChatRef?.();
        return c => String(home?.chatId) === String(chatId) && (isContactHomeChat(c, home) || isStoryLinkedPhone(c, home));
    };
    /** 手机里已有、但还没和本对话绑定的同名纯手机好友（只提示，不自动吞）。 */
    const phoneTwinOf = (contacts, name, chatId) => Object.values(contacts).find(c => c.personaSource === 'phone' && !isStoryLinkedPhone(c, host.getHomeChatRef?.()) && (c.name === name || (c.remark && c.remark === name)));
    const userNamesOf = view => [host.getUserName?.(), view.user?.displayName, myNet(view)].filter(n => n && n !== '我');

    /** 用户亲手认的，记到这段剧情里，以后同一个显示名不再问。 */
    const remember = (chatId, name, item, expectedFloor) => store.mutateChat(s => {
        if (expectedFloor) requireWritableFloor(ctx, expectedFloor);
        const names = { ...s.appData?.storyNames };
        names[name] = { ...item, by: 'user' };
        s.appData = { ...s.appData, storyNames: names };
    }, chatId);

    /** 正文里来消息的人，用户在同一张卡的其他开局里已经认得：带进这个开局，不另建一位。别的开局里的路人不算。 */
    async function joinKnown(view, chatId, cards, items, userNames, home) {
        const names = namesFrom(view, chatId, cards, userNames), found = new Set();
        for (const { group, peer } of items) {
            const known = names[peer], own = storyPersonId(storyChatKey(home), known?.real ?? peer);
            if (group || (known && !(known.as === 'nick' && known.of === own))) continue;
            const name = known?.real ?? peer;
            if (isHolderName(view, name) || candidates(view, chatId, name).length) continue;
            const away = findAway(store.getPhoneState(), home, name, [], { auto: false });
            if (away) found.add(away.id);
        }
        if (!found.size) return view;
        await store.mutatePhone(s => {
            if (!sameStoryChat(home, currentHome(host))) return;
            for (const id of found) if (s.contacts[id]) joinSave(s, id, home);
        });
        return getComposedState(chatId);
    }

    /**
     * 同层：按名片和用户的认领，把名单、自动联系人整理好，返回新的视图。
     * 只动自动收进来的人；没消息又没被用户改过的（多半是重抽掉的路人）顺手拿掉。
     */
    async function settlePeople(view, chatId, cards, items, userNames, rows) {
        const home = currentHome(host);
        view = await joinKnown(view, chatId, cards, items, userNames, home);
        const names = namesFrom(view, chatId, cards, userNames);
        const phone = store.getPhoneState();
        const merged = mergedPeople(names, storyChatKey(host.getHomeChatRef?.()));
        const wanted = new Map();
        const want = name => { if (!isHolderName(view, name)) wanted.set(storyPersonId(storyChatKey(home), name), name); };
        for (const item of items) {
            if (item.group) continue;
            const known = names[item.peer];
            if (known?.as === 'nick') { if (known.of === storyPersonId(storyChatKey(host.getHomeChatRef?.()), known.real) && !merged[known.of]) want(known.real); continue; }
            if (known || !candidates(view, chatId, item.peer).some(c => c.id !== storyPersonId(storyChatKey(host.getHomeChatRef?.()), item.peer))) want(item.peer);
        }
        const facts = name => {
            const n = names[name];
            return n?.as === 'alt' ? { altOf: merged[n.of] ?? n.of, altReal: n.real ?? '', altKnown: !!n.known } : { altOf: '', altReal: '', altKnown: false };
        };
        const mine = Object.values(phone.contacts).filter(c => c.storyAuto && sameStoryChat(c.homeChat, home));
        const idle = mine.filter(c => !wanted.has(c.id) && !c.profileUpdatedAt && !c.pinned && !c.remark && (!c.personaCard || c.loreAuto === true) && !phone.threads[c.id]?.hotMessages.length);
        const inUse = idle.length ? JSON.stringify([names, rows.map(row => row?.extra?.[FLOOR_KEY])]) : '';
        const drop = idle.filter(c => !inUse.includes(c.id)).map(c => c.id);
        const patch = mine.filter(c => !drop.includes(c.id) && Object.entries(facts(c.name)).some(([k, v]) => c[k] !== v)).map(c => c.id);
        const create = [...wanted].filter(([id]) => !phone.contacts[id]);
        if (drop.length || patch.length || create.length) {
            const homeChat = home;
            const now = clock.now();
            await store.mutatePhone(s => {
                if (!sameStoryChat(home, currentHome(host))) return;
                for (const id of drop) leaveSave(s, id);
                for (const id of patch) Object.assign(s.contacts[id], facts(s.contacts[id].name));
                for (const [id, name] of create) {
                    s.contacts[id] = createContact({ id, name, initial: (/[A-Za-z]/.exec(name)?.[0] ?? '#').toUpperCase(), source: 'story_anchor', storyAuto: true, addedAt: now, storyRecognized: true, homeChat, ...facts(name) });
                    s.threads[id] ??= createThread(id);
                }
            });
        }
        if (JSON.stringify(names) !== JSON.stringify(view.appData?.storyNames ?? {})) {
            await store.mutateChat(s => { if (sameStoryChat(home, currentHome(host))) s.appData = { ...s.appData, storyNames: names }; }, chatId);
        } else if (!drop.length && !patch.length && !create.length) return view;
        bus.emit('contact:changed', { source: 'story_names' });
        return getComposedState(chatId);
    }
    // 已并进别人的自动联系人不在视图里，判断「还在不在」要看原始通讯录
    const namesFrom = (view, chatId, cards, userNames) => resolveStoryNames({ cards, previous: view.appData?.storyNames, contacts: view.contacts,
        exists: id => !!(view.contacts[id] ?? store.getPhoneState().contacts[id]), isVisible: visibleIn(chatId), chatId: storyChatKey(host.getHomeChatRef?.()), userNames });
    /** 没有名片时，这个显示名可能是谁：正文里认识的人，或还没和本对话绑定的同名手机好友。 */
    const candidates = (view, chatId, name) => Object.values(view.contacts).filter(c => c.kind !== 'group'
        && (visibleIn(chatId)(c) || c.personaSource === 'phone') && [c.name, c.remark, ...(c.aliases ?? [])].includes(name));

    return { visibleIn, phoneTwinOf, userNamesOf, remember, settlePeople, namesFrom, candidates };
}
