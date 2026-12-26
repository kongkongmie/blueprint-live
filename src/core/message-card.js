// 夹在下一句话里的卡片：一条动态，或从 TA 手机里截下来的一条。两样都存成 feedPost，显示和提示词用同一套。
import { feedAttachment } from '../social/feed-store.js';
import { LiveError } from './errors.js';

export function messageCard(ctx, view, threadId, { feedPostId, peekRef } = {}) {
    if (!peekRef) return feedAttachment(view, threadId, feedPostId);
    const card = ctx.peek.api.card(threadId, peekRef);
    if (!card) throw new LiveError('rejected', '这一条已经不在 TA 的手机里了');
    return { feedPost: { id: card.ref, app: 'peek', label: card.label, text: card.text } };
}
