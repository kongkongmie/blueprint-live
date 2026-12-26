// 当前档放在常用字段里，其他档按联系人及 chatId 收存。切换只移动进度，资料和 peek[chatId] 不搬。
import { hashText } from '../memory/context-reader.js';
import { createDefaultMeetingSession, createThread, normalizeHomeChat } from './schema.js';

import { sameStoryChat, storyChatKey } from '../core/story-chat-key.js';
const owners = {
    agreements: a => a.withContactId,
    chronicles: c => c.sourceThreadId || (c.knowerIds?.length === 1 ? c.knowerIds[0] : null),
    plannedMessages: m => m.contactId,
    anniversaries: a => a.contactId ?? a.withContactId,
};
export const baseId = name => `c-${hashText(name, 40)}`;
export const sameCard = (a, b) => !!a && !!b && !a.isGroup && !b.isGroup &&
    (a.cardId && b.cardId ? a.cardId === b.cardId : !!a.avatar && a.avatar === b.avatar);

// 角色底稿与世界观复用。引用正文提炼的经历和关系图随聊天档移动。
function storyCards(deck) {
    return (deck?.cards ?? []).filter(card => ['history', 'relations'].includes(card.kind)
        && card.sources?.some(source => ['story_history', 'story_summary'].includes(source.type)));
}

function detach(p, id) {
    const { homeChat, presence, doing, meetingSession } = p.contacts[id];
    const slot = { homeChat, presence, doing, meetingSession, thread: p.threads[id], schedule: p.schedules[id], watermark: p.realtime.watermarks?.[id] };
    const deck = p.contacts[id].profileDeck;
    const local = storyCards(deck);
    if (local.length) {
        slot.storyCards = local.map(card => ({ index: deck.cards.indexOf(card), card }));
        deck.cards = deck.cards.filter(card => !local.includes(card));
    }
    // 旧档的防抖/在途请求不能在新档续发，原文留在原档供重试。
    const turn = slot.thread?.pendingTurn;
    const interrupted = turn?.status === 'sending';
    for (const msg of slot.thread?.hotMessages ?? []) {
        if (msg.from !== 'me' || msg.kind === 'retracted') continue;
        if (msg.deliveryState === 'pending' || (interrupted && turn.userMsgIds?.includes(msg.id))) msg.deliveryState = 'failed';
    }
    if (interrupted) turn.status = 'failed';
    delete p.threads[id];
    delete p.schedules[id];
    if (p.realtime.watermarks) delete p.realtime.watermarks[id];
    for (const [field, owner] of Object.entries(owners)) {
        slot[field] = [];
        p[field] = p[field].filter(item => {
            if (owner(item) !== id) return true;
            slot[field].push(item);
            return false;
        });
    }
    return slot;
}

/** 删掉联系人和 TA 名下的聊天、约定、日程、纪事。别人眼里和 TA 的关系也一并去掉。 */
export function removeContact(p, id) {
    detach(p, id);
    delete p.contacts[id];
    delete p.otherSaves?.[id];
    delete p.chatBranches?.[id];
    p.arrivals = (p.arrivals ?? []).filter(item => item.contactId !== id);
    delete p.diary?.[id];
    if (Array.isArray(p.hearts)) p.hearts = p.hearts.filter(item => item.contactId !== id);
    if (p.mail) {
        p.mail.letters = p.mail.letters.filter(letter => letter.contactId !== id);
        for (const key of ['drafts', 'trips', 'past', 'wrote']) delete p.mail[key][id];
    }
    for (const c of Object.values(p.contacts)) delete c.relationships?.toOthers?.[id];
    for (const group of Object.values(p.groups ?? {})) {
        if (!group.participantIds.includes(id)) continue;
        group.participantIds = group.participantIds.filter(key => key !== id);
        if (!group.participantIds.length) removeGroup(p, group.id);
        else if (p.threads[group.id]) p.threads[group.id].participantIds = [...group.participantIds];
    }
}

/** 解散一个群：聊天、分支、约定和纪事一起去掉，成员还在。 */
export function removeGroup(p, id) {
    delete p.groups[id];
    delete p.threads[id];
    delete p.chatBranches?.[id];
    delete p.realtime?.watermarks?.[id];
    for (const [field, owner] of Object.entries(owners)) p[field] = p[field].filter(item => owner(item) !== id);
}

export function switchSave(p, id, home) {
    const c = p.contacts[id];
    if (!storyChatKey(home) || !storyChatKey(c.homeChat) || sameStoryChat(c.homeChat, home) || c.personaSource === 'phone' || p.threads[id]?.kind === 'group') return;
    const slots = (p.otherSaves ??= {})[id] ??= {};
    const next = slots[storyChatKey(home)];
    slots[storyChatKey(c.homeChat)] = detach(p, id);
    delete slots[storyChatKey(home)];
    Object.assign(c, { homeChat: next?.homeChat ?? home, presence: next?.presence ?? 'online', doing: next?.doing ?? '',
        meetingSession: next?.meetingSession ?? createDefaultMeetingSession() });
    if (next?.storyCards?.length) {
        const deck = c.profileDeck ??= { version: 1, cards: [] };
        for (const { index, card } of next.storyCards) {
            deck.cards = deck.cards.filter(item => item.id !== card.id);
            deck.cards.splice(index, 0, card);
        }
    }
    p.threads[id] = next?.thread ?? createThread(id);
    if (next?.schedule) p.schedules[id] = next.schedule;
    if (next?.watermark != null) (p.realtime.watermarks ??= {})[id] = next.watermark;
    for (const field of Object.keys(owners)) p[field].push(...(next?.[field] ?? []));
}

export function currentHome(host) {
    const ref = host.getHomeChatRef?.();
    if (!ref || ref.isGroup || ref.avatar || ref.cardId) return normalizeHomeChat(ref);
    const raw = host.getCardRawSources?.();
    if (raw) return normalizeHomeChat({ ...ref, avatar: raw.avatar, cardId: raw.cardId, charName: raw.charName });
    const chars = host.getStoryCharacters?.() ?? [];
    return normalizeHomeChat(chars.length === 1 ? { ...ref, avatar: chars[0].avatar } : ref);
}

export function selectSaves(p, home) {
    if (!home) return;
    for (const c of Object.values(p.contacts)) {
        const saved = p.otherSaves?.[c.id]?.[storyChatKey(home)];
        const sameGroup = home.isGroup && home.groupId && c.homeChat?.isGroup && home.groupId === c.homeChat.groupId;
        if (saved || sameGroup || sameCard(c.homeChat, home)) {
            switchSave(p, c.id, sameGroup ? { ...home, avatar: c.homeChat.avatar } : home);
        }
    }
}

export function savesOf(p, id) {
    const c = p.contacts[id];
    if (!c?.homeChat || c.personaSource === 'phone' || p.threads[id]?.kind === 'group') return [];
    return [{ homeChat: c.homeChat, thread: p.threads[id] }, ...Object.values(p.otherSaves?.[id] ?? {})];
}
