import { assertCanChat, bondReason } from './bond/state.js';
import { requireSameSave } from './api-saves.js';
import { brainUserSpoke } from './brain.js';
// api 子模块：手机聊天消息（发送 / 戳一戳 / 重试 / 取消 / 已读）、约定账本动作、线下模式入口与启动恢复。
import { userRichPayload } from '../memory/rich-message.js';
import { typedSticker } from '../stickers/typed.js';
import { messageCard } from './message-card.js';
import { clockText } from '../memory/relative-time.js';
import { createThread, makeId } from '../storage/schema.js';
import { LiveError } from './errors.js';
import { requireContact } from './api-contacts.js';
import { patSuffix } from './own/state.js';
import { isContactHomeChat } from './state-view.js';

export function createMessagesApi(ctx) {
    const { host, store, kernel, clock, bus, stickers, cadence, ledger, scheduler, meetFlow, getSettings, getComposedState, storyNow, offsetMinutes } = ctx;

    function requirePhoneAvailable() {
        kernel.guardSession();
        if (ctx.lifeMeet?.paused(store.getLifeId())) throw Object.assign(new Error('线下模式期间暂停手机发送'), { code: 'LIFE_MEET_ACTIVE' });
    }

    return {
        getMessages: (threadId, { limit } = {}) => { const m = (getComposedState().threads[threadId]?.hotMessages ?? []).filter(x => !x.displayHidden); return limit ? m.slice(-limit) : m; },
        getAgreements: (contactId, state) => getComposedState().agreements.filter(a => (!contactId || a.withContactId === contactId) && (!state || a.state === state)),
        getChronicles: () => getComposedState().chronicles,
        getUnread: threadId => getComposedState().contacts[threadId]?.withUser === false ? 0 : getComposedState().threads[threadId]?.unreadCount ?? 0,
        /** 打开会话：未读清零。 */
        async markThreadRead(threadId) {
            const t = getComposedState().threads[threadId];
            if (!t || !t.unreadCount) return;
            await store.mutatePhone(state => { const th = state.threads[threadId]; if (th) { th.unreadCount = 0; th.lastReadMsgId = th.hotMessages.at(-1)?.id ?? null; } });
        },
        /** 跳过防抖，立刻把已排队的消息发出。 */
        async sendNow(threadId) {
            requirePhoneAvailable();
            if (bondReason(store.getPhoneState()?.threads[threadId]?.bond)) await assertCanChat(ctx, threadId);
            return cadence.flush(threadId);
        },
        // —— 线下模式（架构 02 §四）
        getMeetDraft: meetFlow.getMeetDraft,
        openMeetPreview: meetFlow.openMeetPreview,
        updateMeetDraft: meetFlow.updateMeetDraft,
        confirmMeet: meetFlow.confirmMeet,
        partMeet: meetFlow.partMeet,
        async sendMessage(threadId, payload, { immediate = false, poke = false } = {}) {
            requirePhoneAvailable();
            kernel.guard();
            if (store.getLifeId() == null && ctx.floor?.status().unsupportedGroup) throw new LiveError('rejected', '同层手机暂不支持酒馆原生群聊');
            if (getComposedState().contacts[threadId]?.withUser === false) throw new LiveError("rejected", "请在偷窥入口查看");
            const target = ctx.floor?.draftTarget(threadId);
            if (target) {
                ctx.floor.assertDraftTarget(target, threadId);
                const queued = ctx.api.queueDraft(threadId, payload);
                const done = ctx.floor.sendDrafts({ threadId }, target, queued);
                done.catch(() => {});
                const draft = await queued;
                return { msgId: draft.id, deliveryState: target.generation ? 'queued' : 'pending', done };
            }
            const lifeId = store.getLifeId();
            const scope = store.scoped(lifeId);
            payload = typedSticker(payload, stickers, getComposedState().contacts[threadId] ?? null);
            const rich = userRichPayload(payload, host.capabilities?.localMedia);
            const { text, sticker } = payload;
            const body = String(text ?? '').trim();
            const stickerHit = !rich && sticker !== undefined ? stickers.resolve(String(sticker), getComposedState().contacts[threadId] ?? null) : null;
            if (!rich && sticker !== undefined && !stickerHit) throw new LiveError('rejected', `不认识的表情：${sticker}`);
            if (!rich && !body && sticker === undefined) throw new LiveError('unknown', '消息不能为空');
            const now = clock.now();
            const settings = getSettings();
            const curChatId = host.getChatId?.(), storyKey = store.getChatKey(null);
            const curView = getComposedState(curChatId);
            const targetContact = curView.contacts[threadId];
            if (!targetContact) throw new LiveError('unknown', `没有这个联系人：${threadId}`);
            if (bondReason(store.getPhoneState()?.threads[threadId]?.bond)) await assertCanChat(ctx, threadId);
            const preparing = !targetContact.isBrain && ctx.api.prepareFirstCardMessage(threadId, { direct: true, message: rich ?? (stickerHit ? { kind: 'sticker', sticker: stickerHit.name } : { kind: 'text', text: body }) });
            if (preparing) {
                await preparing;
                kernel.guard();
                if (store.getChatKey(null) !== storyKey) throw new LiveError('rejected', '当前正文已切换，请重新发送');
            }
            const inHome = isContactHomeChat(targetContact, host.getHomeChatRef?.() ?? null);
            const stamp = inHome && curView.worldMode === 'story_attached' ? storyNow().time : '';

            const isQuietPresence = !poke && settings.rules.replyCadence === 'realistic' && (targetContact.presence === 'busy' || targetContact.presence === 'asleep');
            const deliveryState = isQuietPresence ? (targetContact.presence === 'asleep' ? 'delivered_asleep' : 'delivered_busy') : 'pending';
            const msg = {
                id: makeId('msg', now), from: 'me',
                ...messageCard(ctx, curView, threadId, payload),
                ...(rich ?? (stickerHit ? { kind: 'sticker', sticker: stickerHit.name, stickerId: stickerHit.stickerId } : { kind: 'text', text: body })),
                ...patSuffix(curView, payload, targetContact),
                ...(rich?.kind === 'image' && rich.src ? { imagePending: true } : {}),
                createdAt: now, displayTime: clockText(now, offsetMinutes), deliveryState, visibility: 'private', markedForStory: false, origin: 'live',
                ...(stamp ? { storyTime: stamp } : {}),
            };
            bus.emit('message:queued', { threadId, message: msg });
            await scope.mutatePhone(state => {
                if (!state.groups?.[threadId]) requireContact(state, threadId);
                (state.threads[threadId] ??= createThread(threadId)).hotMessages.push(msg);
                if (targetContact.isBrain) brainUserSpoke(state);
            });
            if (lifeId !== store.getLifeId()) throw new LiveError('rejected', '人生已切换，请回原档继续');
            requireSameSave(store, targetContact);
            if (targetContact.isBrain) ctx.brain.arm();
            else await scheduler.markConversationDirty(threadId);
            if (lifeId !== store.getLifeId()) throw new LiveError('rejected', '人生已切换，请回原档继续');
            requireSameSave(store, targetContact);
            bus.emit('message:added', { threadId, msgId: msg.id });
            ctx.links.start(scope, threadId, [msg.id]); // 先读着，卡片早点出来

            if (isQuietPresence) return { msgId: msg.id, deliveryState, done: Promise.resolve() };
            const done = Promise.resolve(cadence.submit(threadId, msg.id, { immediate, poke })); // immediate 时 done 在本轮（含冒泡）结束后落定
            done.catch(() => {});
            return { msgId: msg.id, deliveryState, done };
        },
        /** 忙线 / 睡着时「戳一戳」：把最近未回复的消息（或生成一条戳一戳提示）立刻发往模型。 */
        async pokeContact(contactId) {
            requirePhoneAvailable();
            kernel.guard();
            if (ctx.floorGate?.(contactId)) throw new LiveError('rejected', '同层下没有忙线，不需要戳一戳');
            const view = getComposedState();
            const c = view.contacts[contactId];
            if (!c) throw new LiveError('unknown', `没有这个联系人：${contactId}`);
            if (c.isBrain) return ctx.brain.api.sayFirst();
            if (bondReason(store.getPhoneState()?.threads[contactId]?.bond)) await assertCanChat(ctx, contactId);
            const thread = view.threads[contactId];
            const waitingIds = [];
            for (let i = (thread?.hotMessages?.length ?? 0) - 1; i >= 0; i--) {
                const m = thread.hotMessages[i];
                if (m.from !== 'me') break;
                if (m.deliveryState === 'delivered_busy' || m.deliveryState === 'delivered_asleep') waitingIds.unshift(m.id);
            }
            if (waitingIds.length) {
                await store.mutatePhone(p => {
                    for (const m of p.threads[contactId]?.hotMessages ?? []) {
                        if (waitingIds.includes(m.id)) m.deliveryState = 'pending';
                    }
                });
                bus.emit('feats:did', { act: 'poke' });
                for (const id of waitingIds) bus.emit('message:updated', { threadId: contactId, msgId: id });
                return cadence.retry(contactId, { turnId: makeId('turn', clock.now()), userMsgIds: waitingIds, poked: true });
            }
            bus.emit('feats:did', { act: 'poke' });
            return ctx.api.sendMessage(contactId, { text: '（戳了戳你）' }, { immediate: true, poke: true });
        },
        /** 同 turnId 重试：未送达的用户气泡保持原样，不复制。 */
        async retryMessage(threadId, msgId) {
            requirePhoneAvailable();
            kernel.guard();
            if (ctx.floorGate?.(threadId)) throw new LiveError('rejected', '同层下失败的消息仍留在草稿里，请直接再点发送');
            if (bondReason(store.getPhoneState()?.threads[threadId]?.bond)) await assertCanChat(ctx, threadId);
            const thread = getComposedState().threads[threadId];
            const msg = thread?.hotMessages.find(m => m.id === msgId);
            if (!msg || msg.from !== 'me') throw new LiveError('unknown', '找不到这条消息');
            const turnId = msg.turnId ?? thread.pendingTurn?.turnId;
            const ids = thread.hotMessages.filter(m => m.from === 'me' && m.deliveryState === 'failed' && (!turnId || m.turnId === turnId)).map(m => m.id);
            if (!ids.includes(msgId)) ids.push(msgId);
            await store.mutatePhone(state => { for (const m of state.threads[threadId]?.hotMessages ?? []) if (ids.includes(m.id)) m.deliveryState = 'pending'; });
            return cadence.retry(threadId, { turnId: turnId ?? makeId('turn', clock.now()), userMsgIds: ids });
        },
        cancelTurn: threadId => cadence.cancel(threadId, new Error('用户取消')),
        async confirmAgreement(id) {
            if ((store.getLifeId() == null && ctx.floor?.agreements.owns(id))) return ctx.floor.agreements.confirm(id);
            const res = await ledger.confirm(id);
            if (store.getPhoneState().contacts[res.withContactId]?.isBrain) await ctx.brain.agreement(res);
            else await scheduler.markConversationDirty(res.withContactId);
            return res;
        },
        ignoreAgreement: async id => ((store.getLifeId() == null && ctx.floor?.agreements.owns(id)) ? ctx.floor.agreements.ignore(id) : ledger.ignore(id)),
        async updateAgreementState(id, state) {
            if (store.getLifeId() == null && ctx.floor?.agreements.owns(id)) return ctx.floor.agreements.setState(id, state);
            const result = await ledger.setState(id, state);
            if (store.getPhoneState().contacts[result.withContactId]?.isBrain) await ctx.brain.agreement(result);
            return result;
        },
        /** 修改约定的一句话（候选改措辞，有效约定即改期）。目前只有同层支持。 */
        async editAgreement(id, text) {
            if (!(store.getLifeId() == null && ctx.floor?.agreements.owns(id))) throw new LiveError('rejected', '这条约定不在当前楼层，暂时不能改写');
            return ctx.floor.agreements.edit(id, text);
        },
        /** 重新开页 / 重启后：还停在 pending 的用户消息没有活着的 turn，统一标未送达，可点重试。 */
        async recoverStale() {
            let n = 0;
            await store.mutatePhone(p => {
                for (const t of Object.values(p.threads ?? {})) for (const m of t.hotMessages ?? []) if (m.from === 'me' && m.deliveryState === 'pending') { m.deliveryState = 'failed'; n++; }
            });
            n += await meetFlow.recoverStale();
            return n;
        },
    };
}
