/** 主脑的专属聊天索引随主脑整机存档保存。 */
export function meetLife(settings, lifeId) {
    if (lifeId !== 'brain') return settings.lives?.[lifeId];
    const brain = settings.brain;
    return brain && { phone: brain, chat: brain.chat, ...brain.offline };
}

export function meetAvatar(life, contactId) {
    const contact = life?.phone?.contacts?.[contactId];
    if (contact?.meetCardChoice === 'phone') return contact.meetPhoneAvatar ?? '';
    return contact?.cardAvatar || (life?.source?.type === 'card'
        && Object.keys(life.phone.contacts).length === 1 ? life.source.avatar : '');
}

/** 只读宿主楼层，写到待导出的副本。 */
export async function embedDedicatedRows(life, readForeignChat, noReader) {
    for (const [contactId, ref] of Object.entries(life.dedicatedChats ?? {})) {
        if (!readForeignChat) throw noReader();
        (life.dedicatedChatRowsByContact ??= {})[contactId] = structuredClone(await readForeignChat(ref));
    }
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
