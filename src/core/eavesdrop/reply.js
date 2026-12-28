// 偷看到的一段群聊：模型的回信 → 要存下的消息。人生和同层共用，写法和普通群聊一样。
import { dropEchoes } from '../../memory/echo-lines.js';
import { stripThinking } from '../../memory/line-protocol.js';
import { matchQuote } from '../../memory/message-format.js';
import { splitFeed } from '../../social/feed-protocol.js';
import { parseGroupReply } from '../floor-groups.js';

// 收款、换头像这些要有用户在场才成立；拍一拍写出来是「拍了拍你」。
const KINDS = new Set(['text', 'sticker', 'image', 'voice', 'transfer', 'redpacket', 'location', 'link', 'share', 'call', 'retract']);

export function readLook(raw, { group, contacts, stickers, myNames, history = [], newId, stamp = {}, now }) {
    const { bubbles } = parseGroupReply(splitFeed(stripThinking(raw)).text, group, contacts, stickers?.knownNames() ?? [], myNames);
    const out = [];
    for (const bubble of dropEchoes(bubbles, history, [])) {
        if (!KINDS.has(bubble.kind) || (bubble.kind === 'text' && !bubble.text?.trim())) continue;
        const { quoteKeyword, innerVoice, ...body } = bubble;
        const quoteId = quoteKeyword && matchQuote([...history, ...out], quoteKeyword);
        const hit = body.kind === 'sticker' && !body.words ? stickers?.resolve(body.sticker) : null;
        const { text, ...rest } = body;
        out.push({
            ...(body.kind === 'retract' ? { ...rest, kind: 'retracted', retracted: { by: body.from, at: now, text, seenByUser: false } } : body),
            ...(quoteId && { quoteId }), ...(hit && { stickerId: hit.stickerId }), ...stamp,
            id: newId(), visibility: 'group', plotMembers: [...group.participantIds], threadName: group.name, createdAt: now + out.length, deliveryState: 'sent', markedForStory: false, origin: 'live',
        });
    }
    return out;
}
export const speakersOf = messages => messages.map(m => m.from);
