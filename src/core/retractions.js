import { describeTranscript } from '../memory/message-format.js';
import { LiveError } from './errors.js';

export function canRetract(msg, now) {
    const age = now - msg?.createdAt;
    return msg?.from === 'me' && !msg.archived && msg.kind !== 'retracted'
        && !['sep', 'system_note', 'mail'].includes(msg.kind) && msg.deliveryState === 'sent'
        && age >= 0 && age <= 120_000;
}

export function createRetractions(ctx) {
    const { store, clock, kernel, bus } = ctx;
    const pending = new Map();
    const update = (threadId, msgId) => bus.emit('message:updated', { threadId, msgId });

    async function finish(msgId) {
        const entry = pending.get(msgId);
        if (!entry) return;
        pending.delete(msgId);
        kernel.timers.clearTimeout(entry.timer);
        await entry.seenWrite;
        update(entry.threadId, msgId);
    }

    return {
        module: {
            id: 'retractions',
            async deactivate() { await Promise.all([...pending.keys()].map(finish)); },
        },
        api: {
            canRetractMessage: msg => kernel.isEnabled() && canRetract(msg, clock.now()),
            async retractMessage(threadId, msgId) {
                kernel.guard();
                if (ctx.floorGate?.(threadId)) return ctx.floor.api.retract(threadId, msgId);
                await store.mutatePhone(p => {
                    const msgs = p.threads[threadId]?.hotMessages ?? [];
                    const index = msgs.findIndex(m => m.id === msgId);
                    const msg = msgs[index];
                    const at = clock.now();
                    if (!canRetract(msg, at)) throw new LiveError('rejected', '这条消息已无法撤回');
                    if (msg.kind === 'image') {
                        for (let i = msgs.length - 1; i > index; i--) {
                            if (msgs[i].kind === 'avatar' && msgs[i].avatarSource === msgId) msgs.splice(i, 1);
                        }
                    }
                    const { id, from, turnId, createdAt, displayTime, deliveryState, visibility, storyTime, origin, markedForStory } = msg;
                    msgs[index] = {
                        id, from, turnId, createdAt, displayTime, deliveryState, visibility, storyTime, origin, markedForStory,
                        kind: 'retracted',
                        retracted: { by: 'me', at, text: describeTranscript(msg), seenByPeer: msg.seenByPeer === true },
                    };
                });
                bus.emit('feats:did', { act: 'retract' });
                update(threadId, msgId);
            },
            isRetractionPending(threadId, msgId) {
                const entry = pending.get(msgId);
                return entry?.threadId === threadId && clock.now() < entry.until;
            },
            seeRetractingMessage(threadId, msgId) {
                const entry = pending.get(msgId);
                if (!kernel.isEnabled() || entry?.threadId !== threadId || clock.now() >= entry.until || entry.seenWrite) return false;
                entry.seenWrite = (ctx.floorGate?.(threadId) ? ctx.floor.seeRetraction(threadId, msgId) : store.mutatePhone(p => {
                    const msg = p.threads[threadId]?.hotMessages.find(m => m.id === msgId);
                    if (msg?.kind === 'retracted' && msg.from !== 'me') msg.retracted.seenByUser = true;
                })).catch(error => {
                    entry.seenWrite = null;
                    kernel.logger.warn?.('[蓝图Live] 保存撤回已读失败', error);
                });
                return true;
            },
        },
        delay: () => 2000 + Math.floor(Math.random() * 2001),
        show(threadId, msgId, until) {
            if (!kernel.isEnabled()) return;
            const timer = kernel.timers.setTimeout(() => { void finish(msgId); }, Math.max(0, until - clock.now()));
            pending.set(msgId, { threadId, until, timer, seenWrite: null });
        },
    };
}
