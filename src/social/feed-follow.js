// 微博关注。名单存在这部手机自己的 feed.follows 里（人生各一份，正文按聊天），只影响界面，不进提示词。
// 键用界面看到的作者身份：小号记 alt:编号，不记主人，没认出来之前看不出是谁。
export const authorKey = a => a.kind === 'me' ? 'me' : a.kind === 'alt' ? 'alt:' + a.altId : `${a.kind}:${a.contactId || a.name}${a.kind === 'npc' && a.netId ? ':' + a.netId : ''}`;

export const isSelf = a => a.kind === 'me' || !!a.mine;
/** 好友默认已关注，其他人默认没有；用户点过的以名单为准。 */
export const followed = (follows, a) => follows?.[authorKey(a)] ?? a.kind === 'contact';

export function createFollows({ store, bus, current, unread }) {
    const has = author => followed(store.getChatId() == null ? null : store.getChatState().feed?.follows, author);
    return {
        has,
        async set(author, on) {
            const chatId = current();
            if (isSelf(author) || has(author) === !!on) return;
            await store.mutateChat(chat => { (chat.feed.follows ??= {})[authorKey(author)] = !!on; }, chatId);
            bus.emit('feed:changed', { op: 'follow', chatId, unread: unread(), notifications: [] });
        },
    };
}
