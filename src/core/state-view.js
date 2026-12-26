// 全局层 + 正文层组合视图：把全局手机数据（联系人/消息/约定/纪事）与当前聊天的正文状态（世界模式/线下模式会话）合成一张视图。
import { groupContact } from './life-groups.js';
import { createDefaultChatState, createDefaultMeetingSession, createDefaultPhoneState } from '../storage/schema.js';

import { sameStoryChat, storyChatKey } from './story-chat-key.js';
export { sameStoryChat } from './story-chat-key.js';

export const contactHomeChatId = contact => contact?.homeChat?.chatId ?? null;

/** 联系人是否属于 chatId：没绑过 homeChat 的（单测兼容对象）视作属于当前聊天；chatId 为 null 时永远 false。 */
export function isContactHomeChat(contact, chatId) {
    if (chatId == null) return false;
    if (typeof chatId === "object") return contact?.personaSource !== "phone" && sameStoryChat(contact?.homeChat, chatId);
    if (contact?.personaSource === 'phone') return false; // 纯手机人设：不属于任何正文
    const home = contactHomeChatId(contact);
    return !home || home === chatId;
}

/** 纯手机联系人是否被用户在 chatId 这个正文里建立 / 确认过（正文手机消息导入用；仍不算「属于」该正文）。 */
export const isStoryLinkedPhone = (contact, home) => {
    const key = storyChatKey(home);
    return !!key && contact?.personaSource === 'phone' && (contact.storyChats ?? []).includes(key);
};

/** 纪事是否属于纯手机联系人（任何正文都不该看到）。 */
export function isPhoneChronicle(chronicle, contacts = {}) {
    const ownerId = chronicle?.knowerIds?.[0] ?? chronicle?.sourceThreadId;
    return contacts[ownerId]?.personaSource === 'phone';
}

export function chronicleHomeChatId(chronicle, contacts = {}) {
    if (chronicle?.homeChatId) return chronicle.homeChatId;
    const ownerId = chronicle?.knowerIds?.[0] ?? chronicle?.sourceThreadId;
    return ownerId ? contactHomeChatId(contacts[ownerId]) : null;
}

export function composeState({ phone, chat, chatId = null, home = chatId } = {}) {
    const p = phone ?? createDefaultPhoneState();
    const c = chat ?? createDefaultChatState();
    const contacts = {};
    for (const [id, base] of Object.entries(p.contacts)) {
        const copy = structuredClone(base);
        // 跨卡联系人：不把对方在原卡里的线下模式状态带入当前聊天
        const meeting = isContactHomeChat(copy, home) ? c.meetings?.[id] : null;
        const prevPresence = (meeting ?? copy.meetingSession)?.prevPresence;
        copy.meetingSession = { ...createDefaultMeetingSession(), ...structuredClone(meeting ?? {}) };
        if (copy.meetingSession.active) copy.presence = 'meeting';
        else if (copy.presence === 'meeting') copy.presence = prevPresence || 'online';
        const trip = p.mail?.trips?.[id];
        if (trip) copy.doing = trip.line; // 出门在外：聊天、群聊、电话都从这一行知道
        contacts[id] = copy;
    }
    for (const group of Object.values(p.groups ?? {})) contacts[group.id] = groupContact(group);

    return {
        storyHome: home && typeof home === "object" ? { ...home } : null,
        schemaVersion: c.schemaVersion ?? 1,
        worldMode: c.worldMode ?? 'story_attached',
        routineEnabled: !!c.routineEnabled,
        calendarAnchor: c.calendarAnchor ? structuredClone(c.calendarAnchor) : null,
        modeChosen: !!c.modeChosen,
        lastMeetAnchor: c.lastMeetAnchor ?? null,
        user: structuredClone(p.user),
        realtime: structuredClone(p.realtime),
        weatherCache: structuredClone(p.weatherCache ?? {}),
        contacts,
        away: Object.fromEntries(Object.keys(p.mail?.trips ?? {}).map(id => [id, true])),
        ...(p.stayNow && { stayNow: structuredClone(p.stayNow) }),
        meetings: structuredClone(c.meetings ?? {}),
        pendingFriends: structuredClone(c.pendingFriends ?? []),
        pendingStoryImports: structuredClone(c.pendingStoryImports ?? []),
        groups: structuredClone({ ...c.groups, ...p.groups }),
        threads: structuredClone(p.threads),
        agreements: structuredClone(p.agreements),
        chronicles: structuredClone(p.chronicles),
        schedules: structuredClone(p.schedules),
        plannedMessages: structuredClone(p.plannedMessages),
        budget: structuredClone(p.budget),
        moments: structuredClone(c.moments ?? []),
        // 存储层深冻结的动态可安全复用，避免每次取联系人/未读时复制整条时间线。
        feed: Object.isFrozen(c.feed) ? c.feed : structuredClone(c.feed),
        wallet: structuredClone(c.wallet ?? {}),
        music: structuredClone(c.music ?? {}),
        anniversaries: structuredClone(p.anniversaries),
        appData: structuredClone(c.appData ?? {}),
        chatProfiles: structuredClone(p.chatProfiles ?? {}),
    };
}
