import { bondReason, bondText } from './bond/state.js';
import { requireSameSave } from './api-saves.js';
import { brainUserSpoke } from './brain.js';
// api 子模块：手动发送（咩咩 2026-12-15 拍板「发送只留手动」）。
// 回车 / 选表情 → queueDraft：只进待发送区，不发请求、不递进冲突水印、不进 hotMessages，
// 所以日程 / 改写 / 软小结 / 长离线 / 提示词都读不到没发出的话；角色此时发来的消息也不会夹进草稿中间。
// 点「发送」→ commitDrafts：草稿（连同输入框里没回车的残留文字）原子迁入 hotMessages，按发送时刻重刷时间，递进水印，整批交给模型。
import { patSuffix } from './own/state.js';
import { canQuote } from '../memory/message-format.js';
import { userRichPayload } from '../memory/rich-message.js';
import { typedSticker } from '../stickers/typed.js';
import { prepareChatImage } from './avatar-upload.js';
import { messageCard } from './message-card.js';
import { clockText } from '../memory/relative-time.js';
import { createThread, makeId } from '../storage/schema.js';
import { LiveError } from './errors.js';
import { isContactHomeChat } from './state-view.js';

export function createDraftsApi(ctx) {
    const { host, store, kernel, clock, bus, stickers, scheduler, getSettings, getComposedState, storyNow, offsetMinutes } = ctx;

    function cleanPayload(payload = {}, contact = null) {
        payload = typedSticker(payload, stickers, contact);
        const rich = userRichPayload(payload, host.capabilities?.localMedia);
        if (rich) return rich;
        const { text, sticker, stickerId } = payload;
        if (stickerId || (sticker !== undefined && sticker !== null)) {
            const hit = (stickerId && stickers.resolveId(stickerId)) || stickers.resolve(sticker, contact);
            if (!hit) throw new LiveError('rejected', `不认识的表情：${sticker ?? stickerId}`);
            return { kind: 'sticker', sticker: hit.name, stickerId: hit.stickerId };
        }
        const body = String(text ?? '').trim();
        if (!body) throw new LiveError('rejected', '消息不能为空');
        return { kind: 'text', text: body };
    }

    function requireTarget(threadId) {
        const c = getComposedState().contacts[threadId];
        if (c?.withUser === false) throw new LiveError("rejected", "请在偷窥入口查看");
        if (!c) throw new LiveError('unknown', `没有这个联系人：${threadId}`);
        return c;
    }

    async function queueDraft(threadId, payload, target = ctx.floor?.draftTarget(threadId)) {
        const lifeId = store.getLifeId();
        const scope = store.scoped(lifeId);
        kernel.guard();
        const contact = requireTarget(threadId);
        if (target) ctx.floor.assertDraftTarget(target, threadId);
        if (payload.kind === 'image' && payload.file) {
            const src = await prepareChatImage(payload.file, host, () => kernel.guard());
            kernel.guard();
            if (lifeId == null) requireSameSave(store, contact);
            if (!src && !String(payload.desc ?? '').trim()) throw new LiveError('rejected', '图片上传失败，请重试或写一句描述');
            payload = { ...payload, src };
        }
        const fields = cleanPayload(payload, contact);
        const seen = getComposedState(host.getChatId?.(), lifeId);
        Object.assign(fields, patSuffix(seen, payload, seen.contacts[threadId]), messageCard(ctx, seen, threadId, payload));
        const now = clock.now();
        const draft = { id: makeId('draft', now), ...fields, createdAt: now };
        if (target) {
            const thread = getComposedState().threads[target.threadId];
            if (typeof payload.quoteId === 'string' && canQuote(thread?.hotMessages.find(m => m.id === payload.quoteId))) draft.quoteId = payload.quoteId;
            await ctx.floor.queueFloorDraft(threadId, target, draft);
        } else {
            await scope.mutatePhone(p => {
                if (!p.contacts[threadId] && !p.groups?.[threadId] && lifeId != null) return;
                const t = (p.threads[threadId] ??= createThread(threadId));
                if (typeof payload.quoteId === 'string' && canQuote(t.hotMessages.find(m => m.id === payload.quoteId))) draft.quoteId = payload.quoteId;
                (t.draftMessages ??= []).push(draft);
            });
        }
        bus.emit('draft:changed', { threadId, op: 'queued', draftId: draft.id });
        return draft;
    }

    return {
        /** sending：已经发出、正等回复，界面当发出的消息显示。 */
        getDrafts: threadId => structuredClone(getComposedState().threads[threadId]?.draftMessages ?? [])
            .map(d => (ctx.floor?.isSending(d.id) ? { ...d, sending: true } : d)),
        /** 回车：进待发送区。返回草稿记录。 */
        queueDraft: (threadId, payload) => queueDraft(threadId, payload),
        /** 撤回一条待发送。 */
        async removeDraft(threadId, draftId) {
            const target = ctx.floor?.draftTarget(threadId);
            const removed = target ? await ctx.floor.removeFloorDraft(threadId, target, draftId) : await store.mutatePhone(p => {
                const t = p.threads[threadId];
                if (!t?.draftMessages?.length) return false;
                const before = t.draftMessages.length;
                t.draftMessages = t.draftMessages.filter(d => d.id !== draftId);
                return t.draftMessages.length !== before;
            });
            if (removed) bus.emit('draft:changed', { threadId, op: 'removed', draftId });
            return removed;
        },
        /**
         * 点「发送」：opts.text = 输入框里还没回车的文字（会并入同一批，排在最后）。
         * 返回 { msgIds, deliveryState, done }；忙线 / 睡着（拟真节奏）时只标已送达不请求，等戳一戳或对方醒来。
         */
        async commitDrafts(threadId, { text, quoteId, feedPostId, peekRef, confirmLargePrompt, confirmation } = {}) {
            kernel.guardSession();
            if (ctx.lifeMeet?.paused(store.getLifeId())) throw Object.assign(new Error('线下模式期间暂停手机发送'), { code: 'LIFE_MEET_ACTIVE' });
            kernel.guard();
            if (store.getLifeId() == null && ctx.floor?.status().unsupportedGroup) throw new LiveError('rejected', '同层手机暂不支持酒馆原生群聊');
            if (store.getLifeId() == null && confirmLargePrompt === true) {
                const done = ctx.floor.api.sendDrafts({ threadId, confirmLargePrompt, confirmation });
                done.catch(() => {});
                return { msgIds: [], deliveryState: 'pending', done, floor: true };
            }
            const contact = requireTarget(threadId);
            const extra = String(text ?? '').trim();
            const target = ctx.floor?.draftTarget(threadId);
            if (target) {
                // 同层：草稿整批挂到本层一轮；正文生成中先留作草稿，落定后自动发出
                const have = ctx.floor.floorDrafts(target);
                ctx.floor.assertDraftTarget(target, threadId);
                if (!have.length && !extra) throw new LiveError('rejected', '没有要发送的消息');
                const queued = extra ? queueDraft(threadId, { text: extra, quoteId, feedPostId, peekRef }, target) : null;
                const done = ctx.floor.sendDrafts({ threadId, draftIds: have.map(d => d.id) }, target, queued);
                done.catch(() => {});
                if (queued) await queued;
                return { msgIds: [], deliveryState: target.generation ? 'queued' : 'pending', done, deferred: !!target.generation, floor: true };
            }
            const lifeId = store.getLifeId();
            const scope = store.scoped(lifeId);
            const queued = getComposedState().threads[threadId]?.draftMessages ?? [];
            if (!queued.length && !extra) throw new LiveError('rejected', '没有要发送的消息');
            const said = extra ? cleanPayload({ text: extra }, contact) : null; // 手打的「表情：」在这里认
            const curChatId = host.getChatId?.(), storyKey = store.getChatKey(null);
            const preparing = !bondReason(scope.getPhoneState()?.threads[threadId]?.bond) && !contact.isBrain && contact.kind !== 'group' && ctx.api.prepareFirstCardMessage(threadId, { message: said && { ...said, quoteId, feedPostId, peekRef } });
            if (preparing) {
                await preparing;
                kernel.guard();
                if (store.getChatKey(null) !== storyKey) throw new LiveError('rejected', '当前正文已切换，请重新发送');
            }

            const now = clock.now();
            const view = getComposedState(curChatId);
            const stamp = isContactHomeChat(contact, curChatId) && view.worldMode === 'story_attached' ? storyNow().time : '';
            const quiet = getSettings().rules.replyCadence === 'realistic' && (contact.presence === 'busy' || contact.presence === 'asleep');
            const deliveryState = quiet ? (contact.presence === 'asleep' ? 'delivered_asleep' : 'delivered_busy') : 'pending';
            const toMsg = payload => ({
                ...payload,
                ...(payload.kind === 'image' && payload.src ? { imagePending: true } : {}),
                id: makeId('msg', now), from: 'me',
                createdAt: now, displayTime: clockText(now, offsetMinutes), deliveryState, visibility: 'private', markedForStory: false, origin: 'live',
                ...(stamp ? { storyTime: stamp } : {}),
            });

            let refusal = '';
            const msgs = await scope.mutatePhone(p => {
                if (!p.contacts[threadId] && !p.groups?.[threadId] && lifeId != null) return;
                const t = (p.threads[threadId] ??= createThread(threadId));
                const batch = [...(t.draftMessages ?? [])];
                if (extra) {
                    const quote = typeof quoteId === 'string' && canQuote(t.hotMessages.find(m => m.id === quoteId));
                    batch.push({ ...said, ...(quote ? { quoteId } : {}), ...messageCard(ctx, view, threadId, { feedPostId, peekRef }) });
                }
                if (!batch.length) return [];
                const out = batch.map(toMsg);
                refusal = bondReason(t.bond);
                if (refusal) {
                    if (t.bond.theirs !== 'ok') t.bond.found = true;
                    for (const msg of out) msg.deliveryState = 'refused';
                }
                t.hotMessages.push(...out);
                if (refusal) t.hotMessages.push({ id: makeId('msg', now), from: 'system', kind: 'system_note',
                    text: bondText(refusal), bondNote: refusal, createdAt: now, deliveryState: 'sent', visibility: 'private' });
                if (contact.isBrain) brainUserSpoke(p);
                t.draftMessages = [];
                return out;
            });
            if (!msgs?.length) throw new LiveError('rejected', '没有要发送的消息');
            if (lifeId !== store.getLifeId()) throw new LiveError('rejected', '人生已切换，请回原档继续');
            requireSameSave(store, contact);
            if (refusal) {
                bus.emit('bond:changed', { contactId: threadId });
                bus.emit('draft:changed', { threadId, op: 'committed', count: msgs.length });
                return { msgIds: msgs.map(m => m.id), deliveryState: 'refused', done: Promise.resolve() };
            }
            if (contact.isBrain) ctx.brain.arm();
            else if (contact.kind !== 'group') await scheduler.markConversationDirty(threadId);
            if (lifeId !== store.getLifeId()) throw new LiveError('rejected', '人生已切换，请回原档继续');
            requireSameSave(store, contact);
            for (const m of msgs) {
                bus.emit('message:queued', { threadId, message: m });
                bus.emit('message:added', { threadId, msgId: m.id });
            }
            bus.emit('draft:changed', { threadId, op: 'committed', count: msgs.length });

            const msgIds = msgs.map(m => m.id);
            ctx.links.start(scope, threadId, msgIds);
            if (quiet) return { msgIds, deliveryState, done: Promise.resolve() };
            const done = Promise.resolve(ctx.cadence.submitBatch(threadId, msgIds));
            done.catch(() => {});
            return { msgIds, deliveryState, done };
        },
    };
}
