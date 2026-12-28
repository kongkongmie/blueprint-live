import { cardNameIsHolder, effectiveCardKind, isCardHolder, matchesPerson } from '../memory/card-kind.js';
import { cardMaterial } from '../memory/card-import.js';
import { lazyCopy } from './lazy-view.js';
import { sameStoryChat } from './story-chat-key.js';
import { isAway } from '../storage/contact-saves.js';

export function isHolderName(view, name) {
    const card = view.appData?.cardImport;
    return !!card && !view.storyHome?.isGroup && matchesPerson(name, card) && cardNameIsHolder(view.appData);
}

/** 视图里不该有的人：世界卡、多人卡的卡名，和没在这个开局加过的人。 */
export function cardHolderIds(contacts, appData, home, isStory) {
    return new Set(Object.values(contacts).filter(contact => (isStory && isAway(contact, home)) || isCardHolder(contact,
        isStory && !sameStoryChat(contact.homeChat, home) ? null : appData)).map(contact => contact.id));
}

export function publicCardPhone(phone, store, host) {
    const isStory = store.getLifeId() == null;
    if (!phone) return phone;
    const home = isStory ? host.getHomeChatRef?.() : null;
    const chat = !isStory || home?.chatId != null ? store.getChatState() : null;
    return withoutCardHolders(phone, cardHolderIds(phone.contacts, chat?.appData, home, isStory));
}

/** 只投影读取用的状态。卡名联系人、收藏和楼层原文仍留在存档。 */
export function withoutCardHolders(state, hidden) {
    if (!state || !hidden.size) return state;
    const keep = id => !hidden.has(id);
    // 还没取的那几位接着推迟，不然每读一次都把所有人的消息复制一遍。
    const entries = (obj, map = item => item) => {
        const rest = Object.keys(obj ?? {}).filter(keep);
        return lazyCopy(obj ?? {}, Object.fromEntries(rest.map(id => [id, map])), rest);
    };
    const members = item => item.kind === 'group' && item.participantIds?.some(id => !keep(id))
        ? { ...item, participantIds: item.participantIds.filter(keep) } : item;
    const thread = item => {
        const group = members(item);
        if (group.kind !== 'group') return group;
        const hotMessages = group.hotMessages?.filter(msg => keep(msg.from) && !msg.people?.some(id => !keep(id)));
        return hotMessages?.length === group.hotMessages?.length ? group : { ...group, hotMessages };
    };
    const lists = {
        agreements: item => keep(item.withContactId),
        chronicles: item => keep(item.sourceThreadId) && !item.knowerIds?.some(id => !keep(id)),
        plannedMessages: item => keep(item.contactId),
        anniversaries: item => keep(item.contactId ?? item.withContactId),
        hearts: item => keep(item.contactId),
        pendingStoryImports: item => item.groupName || !isHolderName(state, item.senderName),
    };
    return lazyCopy(state, {
        contacts: value => entries(value, members), threads: value => entries(value, thread), groups: value => entries(value, members),
        schedules: value => entries(value), meetings: value => entries(value),
        ...Object.fromEntries(Object.entries(lists).map(([field, allowed]) => [field, value => Array.isArray(value) ? value.filter(allowed) : value])),
    });
}

export function cardPersonProfile(material, person, kind) {
    const names = [person.name, ...(person.aliases ?? [])];
    const same = row => names.some(name => matchesPerson(name, row));
    const fieldText = kind === 'people' ? [...new Set((material?.fieldPeople ?? []).filter(same).map(row => row.text))].join('\n\n') : '';
    return { fieldText, profiles: (material?.profiles ?? []).filter(same) };
}

export function pendingCardPeople(appData) {
    const saved = appData?.storyPeople ?? [];
    const card = appData?.cardImport, kind = effectiveCardKind(appData), material = cardMaterial(card);
    const people = kind === 'people' && material ? (card.people ?? []).map(person => {
        const netId = Object.keys(appData.dossiers ?? {}).find(id => appData.dossiers[id].cardKeys?.includes(card.avatar));
        const prior = saved.find(row => (!row.netId || row.netId === netId) && matchesPerson(row.name, person));
        return { ...prior, ...person, brief: prior?.brief || '卡里的人', cardPerson: true };
    }) : [];
    const other = saved.filter(row => !people.some(person => (row.netId || '') === (person.netId || '') && matchesPerson(row.name, person)));
    return [...people, ...other].map(person => {
        const ownMaterial = !person.netId || appData?.dossiers?.[person.netId]?.cardKeys?.includes(card?.avatar);
        const { profiles, fieldText } = cardPersonProfile(ownMaterial ? material : null, person, kind);
        const personaCard = [...new Set([fieldText, ...profiles.map(row => row.text)].filter(Boolean))].join('\n\n') || person.text || '';
        return { ...person, personaCard };
    });
}

export function dismissCardPerson(appData, person) {
    const people = appData.storyPeople ??= [];
    const saved = people.find(row => (row.netId || '') === (person.netId || '') && matchesPerson(person.name, row));
    if (saved) saved.dismissed = true;
    else people.push({ name: person.name, aliases: person.aliases ?? [], ...(person.netId && { netId: person.netId }), dismissed: true });
}

/** 离开正文后读不到该档的卡分类。沿用联系人已有的占位标记作兜底，进正文仍以当前判型为准。 */
export async function rememberStoryCardHolders(store, home, appData) {
    if (!home || home.isGroup || !appData?.cardImport) return;
    const check = contact => {
        if (contact.name !== appData.cardImport.name || !sameStoryChat(contact.homeChat, home)) return null;
        return isCardHolder(contact, appData);
    };
    const changed = contact => { const next = check(contact); return next !== null && next !== !!contact.worldImportHolder; };
    if (!Object.values(store.getPhoneState().contacts).some(changed)) return;
    await store.mutatePhone(phone => {
        for (const contact of Object.values(phone.contacts).filter(changed)) contact.worldImportHolder = check(contact);
    });
}
