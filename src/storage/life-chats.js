export function meetAvatar(life, contactId) {
    return life?.phone?.contacts?.[contactId]?.cardAvatar || (life?.source?.type === 'card'
        && Object.keys(life.phone.contacts).length === 1 ? life.source.avatar : '');
}

/** 导入或复制出来的人生不再指向酒馆里的专属聊天，楼层随身带着，下次进线下模式时重建。 */
export function detachLifeChats(life) {
    for (const [id, ref] of Object.entries(life.dedicatedChats ?? {})) {
        (life.importedChats ??= {})[id] = { ...ref, rows: life.dedicatedChatRowsByContact?.[id] ?? [] };
    }
    delete life.dedicatedChats;
    delete life.dedicatedChatRowsByContact;
    return life;
}
