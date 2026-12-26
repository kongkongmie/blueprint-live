export function storyChatKey(home) {
    const owner = home?.isGroup ? home.groupId : home?.avatar;
    return owner && home.chatId ? JSON.stringify([home.isGroup ? 'group' : 'card', String(owner), String(home.chatId)]) : null;
}

export function sameStoryChat(a, b) {
    const key = storyChatKey(a);
    return key !== null && key === storyChatKey(b);
}