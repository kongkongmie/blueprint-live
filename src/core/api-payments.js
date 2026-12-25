import { LiveError } from './errors.js';
import { makeId } from '../storage/schema.js';
import { clockText } from '../memory/relative-time.js';
import { importedStoryCard } from '../memory/story-media.js';

export function createPaymentsApi({ store, kernel, clock, bus, getComposedState, offsetMinutes, floorGate }) {
    const reject = text => { throw new LiveError('rejected', text); };
    return {
        async settlePayment({ threadId, messageId, action, expected } = {}) {
            kernel.guard();
            if (!['accept', 'return'].includes(action)) reject('操作无效');
            const lifeId = store.getLifeId();
            const contact = getComposedState().contacts[threadId] ?? getComposedState().groups?.[threadId];
            if (!contact || floorGate?.(threadId)) reject('当前会话不能这样操作');
            const saveId = contact.homeChat?.chatId ?? null;
            if (expected && (expected.lifeId !== lifeId || expected.saveId !== saveId)) reject('存档已切换，请重新打开会话');
            const scope = store.scoped(lifeId);
            const now = clock.now();
            let result;
            await scope.mutatePhone(phone => {
                kernel.guard();
                const current = phone.contacts[threadId] ?? phone.groups?.[threadId];
                if (store.getLifeId() !== lifeId || !current || (current.homeChat?.chatId ?? null) !== saveId) reject('存档已切换，请重新打开会话');
                const thread = phone.threads?.[threadId];
                const raw = thread?.hotMessages?.find(m => m.id === messageId);
                const message = importedStoryCard(raw);
                if (!message || !message.from || ['me', 'system'].includes(message.from) || !['transfer', 'redpacket'].includes(message.kind)) reject('这条消息不能这样操作');
                if (['accepted', 'returned'].includes(message.status)) { result = { ok: true, status: message.status, changed: false }; return; }
                if (message.status != null && message.status !== 'pending') reject('这条消息不能这样操作');
                const status = action === 'return' ? 'returned' : 'accepted';
                raw.status = status;
                const label = message.kind === 'redpacket' ? '红包' : '转账';
                const text = `你${action === 'return' ? '退回' : '收下'}了 TA 的${label}`;
                thread.hotMessages.push({ id: makeId('msg', now), from: 'system', kind: 'system_note', text, targetId: messageId,
                    createdAt: now, displayTime: clockText(now, offsetMinutes), deliveryState: 'sent', visibility: 'private', origin: 'live' });
                result = { ok: true, status, changed: true, packet: message.kind === 'redpacket' && action === 'accept' };
            });
            if (!result) reject('存档已切换，请重新打开会话');
            if (result.changed) {
                bus.emit('message:updated', { threadId, msgId: messageId });
                if (result.packet) bus.emit('feats:did', { act: 'packet' });
            }
            return { ok: true, status: result.status, changed: result.changed };
        },
    };
}
