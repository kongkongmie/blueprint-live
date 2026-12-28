// TA 用我发过的表情：这个聊天里我最近发的一小批，也算 TA 认识的。
const RECENT = 8;

/** 把表情包库收成「这个人在这个聊天里能用的」。messages 是这段聊天的消息，从旧到新。 */
export function chatStickers(library, contact, messages = []) {
    const mine = new Map();
    for (let i = messages.length - 1; i >= 0 && mine.size < RECENT; i--) {
        const { kind, from, stickerId, deliveryState } = messages[i];
        if (kind !== 'sticker' || from !== 'me' || !stickerId || mine.has(stickerId) || ['failed', 'refused', 'draft'].includes(deliveryState)) continue;
        const hit = library.resolveSent(stickerId, contact); // 删掉的、停用的不算
        if (hit) mine.set(stickerId, hit);
    }
    const sentNames = [...mine.values()].map(item => item.name);
    const byName = name => [...mine.values()].find(item => item.name === name);
    return {
        /** 给模型的名单：照常抽一批，抽到过的不重复列。 */
        sample: (names = library.sample(contact)) => [...new Set([...names, ...sentNames])],
        knownNames: () => new Set([...library.knownNames(contact), ...sentNames]),
        /** 同名的优先用我发过的那张；开了「同名随机换图」就先从 TA 自己的表情包里挑。 */
        resolve: name => library.sameNameRandom() ? library.resolve(name, contact) ?? byName(name) : byName(name) ?? library.resolve(name, contact),
    };
}
