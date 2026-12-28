import { nameMatches, shownInitial, shownName } from '../core/names.js';
// 通讯录视图模型（纯逻辑，无 DOM）：按首字母分组，列出待加朋友与纯手机 / 跨卡来源标记。

const PRESENCE_TEXT = { busy: '忙线', asleep: '可能睡了', meeting: '线下模式中' };
/** 通讯录副标题：此刻在做什么 / 状态；都没有就留空（人设只在资料卡里出现）。 */
export const contactSubtitle = c => String(c.doing || '').trim() || PRESENCE_TEXT[c.presence] || '';

export function buildContactsView(data, filter = '') {
    const needle = String(filter).trim().toLowerCase();
    const groups = new Map();
    const sorted = [...data.getContacts()].sort((a, b) => shownInitial(a).localeCompare(shownInitial(b)) || shownName(a).localeCompare(shownName(b)));
    for (const c of sorted) {
        if (needle && !nameMatches(c, needle) && !shownInitial(c).toLowerCase().includes(needle)) continue;
        const key = c.kind === 'group' ? '群聊' : shownInitial(c);
        if (!groups.has(key)) groups.set(key, []);
        const phoneOnly = c.personaSource === 'phone' && c.kind !== 'group';
        groups.get(key).push({
            ...c,
            subtitle: c.kind === 'group' ? `${c.participantIds?.length ?? 0} 位好友` : contactSubtitle(c),
            phoneOnly,
            inCurrentChat: phoneOnly ? false : (data.isContactInCurrentChat?.(c.id) ?? true),
            homeChatLabel: phoneOnly ? '' : (c.homeChat?.charName || ''),
        });
    }
    return {
        groups: [...groups].sort(([a], [b]) => Number(b === '群聊') - Number(a === '群聊')).map(([initial, people]) => ({ initial, people })),
        pending: data.getPendingFriends(),
        onlyMet: data.getSettings().rules.onlyAddMetInStory,
        filter: needle,
        empty: groups.size === 0,
    };
}

export function writableChat(data) {
    if (!data.isEnabled()) return false;
    if (data.context?.get().type === 'life') return true;
    const f = data.floor?.status();
    return !f?.historical && !f?.generating && !f?.unsupportedGroup && !(f?.gated && f.readOnly);
}

export function canCallContact(data, c) {
    if (!data.isEnabled() || !data.call || c.kind === 'group' || c.isFarmer || data.context?.get().type !== 'life') return false;
    const transport = data.getTransportStatus?.();
    if (transport?.configured === false || transport?.backgroundAllowed === false || data.lifeMeet?.active?.()) return false;
    if (!c.isBrain && data.bond?.view(c.id)?.canChat === false) return false;
    const call = data.call.get?.(), stay = data.stay?.get?.();
    return !(call && call.phase !== 'ended' && call.contactId !== c.id)
        && !(stay && stay.phase !== 'ended' && stay.contactId === c.id);
}
