// 联系人只有一份，人设共用；进度按开局（卡 + 聊天）分开。当前档放在常用字段里，其他档收在 otherSaves，切换只移动进度，资料和 peek[chatId] 不搬。
// 没在这个开局加过的人不带过来：TA 停在自己最后那个开局里（isAway），由 card-contacts 从视图里去掉。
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

// 是不是自动收进来的、是谁的小号，都是这个开局的事，跟着进度走。
const FACTS = ['storyAuto', 'altOf', 'altReal', 'altKnown'];
const factsOf = from => Object.fromEntries(FACTS.filter(key => from?.[key] !== undefined).map(key => [key, from[key]]));

// 角色底稿与世界观复用。引用正文提炼的经历和关系图随聊天档移动。
function storyCards(deck) {
    return (deck?.cards ?? []).filter(card => ['history', 'relations'].includes(card.kind)
        && card.sources?.some(source => ['story_history', 'story_summary'].includes(source.type)));
}

function detach(p, id) {
    const { homeChat, presence, doing, meetingSession } = p.contacts[id];
    const slot = { ...factsOf(p.contacts[id]), homeChat, presence, doing, meetingSession, thread: p.threads[id], schedule: p.schedules[id], watermark: p.realtime.watermarks?.[id] };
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

/** 切到 home 那一档，没有就开一份空的。facts 只在开新档时用。 */
export function switchSave(p, id, home, facts = null) {
    const c = p.contacts[id];
    if (!storyChatKey(home) || !storyChatKey(c.homeChat) || sameStoryChat(c.homeChat, home) || c.personaSource === 'phone' || p.threads[id]?.kind === 'group') return;
    const slots = (p.otherSaves ??= {})[id] ??= {};
    const next = slots[storyChatKey(home)];
    slots[storyChatKey(c.homeChat)] = detach(p, id);
    delete slots[storyChatKey(home)];
    Object.assign(c, { homeChat: next?.homeChat ?? home, presence: next?.presence ?? 'online', doing: next?.doing ?? '',
        meetingSession: next?.meetingSession ?? createDefaultMeetingSession() });
    for (const key of FACTS) delete c[key];
    Object.assign(c, factsOf(next ?? facts));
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

const sameGroup = (a, b) => !!(a?.isGroup && b?.isGroup && a.groupId && a.groupId === b.groupId);
/** 群聊里每位成员记着自己那张卡的头像，换档时别丢。 */
const homeFor = (c, home) => sameGroup(c.homeChat, home) ? { ...home, avatar: c.homeChat.avatar } : home;

/** 正文联系人此刻停在别的开局里。认不出是哪段聊天的（没有卡也没有群）照旧当作在。 */
export const isAway = (c, home) => c.kind !== 'group' && !c.isBrain && c.personaSource !== 'phone'
    && !!storyChatKey(home) && !!storyChatKey(c.homeChat) && !sameStoryChat(c.homeChat, home);

/** 同一张卡（或同一个酒馆群）的其他开局里加过、这个开局还没加的人。 */
export const awayPeople = (p, home) => Object.values(p.contacts).filter(c => isAway(c, home) && (sameCard(c.homeChat, home) || sameGroup(c.homeChat, home)));

/** 用户认得的人：自己加的，或自动收进来后改过资料的。其余多半是那个开局里的路人。 */
export const isKnownPerson = c => !c.storyAuto || !!c.profileUpdatedAt || !!c.remark || !!c.pinned;

/** 按名字在其他开局里找同一个人。auto 为假时不算路人。 */
export function findAway(p, home, name, aliases = [], { auto = true } = {}) {
    const people = awayPeople(p, home).filter(c => auto || isKnownPerson(c)).sort((a, b) => isKnownPerson(b) - isKnownPerson(a));
    const wanted = [name, ...aliases];
    return people.find(c => c.name === name) ?? people.find(c => wanted.includes(c.name) || c.aliases?.some(alias => wanted.includes(alias)));
}

/** 把其他开局里的人加进这个开局：人设沿用，进度从空的开始，原来那份不动。 */
export function joinSave(p, id, home) {
    switchSave(p, id, homeFor(p.contacts[id], home));
    return p.contacts[id];
}

/** 从这个开局里拿掉一个人。别的开局还有 TA 就只丢这一份。 */
export function leaveSave(p, id) {
    const other = Object.values(p.otherSaves?.[id] ?? {}).at(-1), here = storyChatKey(p.contacts[id]?.homeChat);
    if (!other || !here) return removeContact(p, id);
    switchSave(p, id, other.homeChat);
    delete p.otherSaves[id][here];
}

/** 卡名本人（酒馆群聊里是各位成员）不用加，开了哪段聊天就在哪段。 */
const isLead = (c, home) => !c.storyAuto && (sameCard(c.homeChat, home) || sameGroup(c.homeChat, home))
    && (c.source === 'main_card' || (!home.isGroup && c.name === home.charName));

/**
 * 读存档时切到当前开局：这里加过的人、主角，以及分支 / 存档点从原聊天带来的人。
 * origin 是酒馆记在分支里的原聊天名。只带一次，之后两边各加各的。
 */
export function selectSaves(p, home, origin = '') {
    if (!home) return;
    const key = storyChatKey(home), from = origin && storyChatKey({ ...home, chatId: origin });
    const fresh = key && from && from !== key && !p.branchedFrom?.[key];
    if (fresh) (p.branchedFrom ??= {})[key] = from;
    for (const c of Object.values(p.contacts)) {
        const source = !fresh ? null : storyChatKey(c.homeChat) === from ? c : p.otherSaves?.[c.id]?.[from];
        if (source || p.otherSaves?.[c.id]?.[key] || isLead(c, home)) switchSave(p, c.id, homeFor(c, home), source);
        if (fresh && c.storyChats?.includes(from) && !c.storyChats.includes(key)) c.storyChats.push(key);
    }
}

/** 换了开局，谁在哪一档和存盘里的不一样了。 */
export const savesMoved = (p, saved) => Object.keys(p.branchedFrom ?? {}).length !== Object.keys(saved?.branchedFrom ?? {}).length
    || Object.values(p.contacts).some(c => storyChatKey(c.homeChat) !== storyChatKey(saved?.contacts?.[c.id]?.homeChat));

export function savesOf(p, id) {
    const c = p.contacts[id];
    if (!c?.homeChat || c.personaSource === 'phone' || p.threads[id]?.kind === 'group') return [];
    return [{ homeChat: c.homeChat, thread: p.threads[id] }, ...Object.values(p.otherSaves?.[id] ?? {})];
}
