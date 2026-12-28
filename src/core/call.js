import { assertCanChat, bondReason } from './bond/state.js';
import { brainFeaturePersona } from './brain-feature.js';
// 打电话：在人生里和联系人通话。只走副 API；每说完一轮就记进手机存档的 callNow，
// 挂断时变成聊天里的一条通话记录。中途关了网页，下次进来照样补成一条。
import { callDuration, parseCallReply } from '../memory/call-format.js';
import { buildStageMessages } from '../memory/stage-prompt.js';
import { clockText } from '../memory/relative-time.js';
import { resolvePhoneClock } from '../realtime/clocks.js';
import { createThread, makeId } from '../storage/schema.js';
import { myNet } from './net-name.js';
import { LiveError } from './errors.js';
import { composeState } from './state-view.js';

const MAX_TEXT = 500;
const MAX_LINES = 20;
const RING_AFTER = 4000; // TA 的「未接来电」后面没有别的话，才当成正在打来
const RING_FOR = 25000;
// TA 说完就挂的那几句也算进时长：大约一秒四个字。
const speaking = lines => lines.reduce((ms, { text }) => ms + 600 + text.length * 250, 0);

/** 把一通电话写成聊天里的一条。同一通重复写只会更新，不会多出来。 */
export function settleCall(phone, call, now, offsetMinutes) {
    if (phone.callNow?.id === call.id) delete phone.callNow;
    if (!phone.contacts[call.contactId]) return null;
    const thread = phone.threads[call.contactId] ??= createThread(call.contactId);
    const msg = {
        id: call.id, from: call.incoming ? call.contactId : 'me', kind: 'call',
        ...(call.answeredAt ? { duration: callDuration((call.endedAt ?? call.lastAt ?? call.answeredAt) - call.answeredAt), lines: call.lines,
            ...(call.summary && { summary: call.summary }), ...(call.endedBy === 'ta' && { endedBy: 'ta' }) } : { missed: true, ...(call.declined && { declined: true }) }),
        createdAt: now, displayTime: clockText(now, offsetMinutes), deliveryState: 'sent', visibility: 'private', markedForStory: false, origin: 'live',
    };
    const at = thread.hotMessages.findIndex(m => m.id === call.id);
    if (at < 0) thread.hotMessages.push(msg); else thread.hotMessages[at] = { ...msg, createdAt: thread.hotMessages[at].createdAt };
    return msg;
}

/** 人生里和一位联系人的请求：打电话、一起待着共用。extra 是 buildStageMessages 里各自要的那几项。 */
export function stageRequest(ctx, { lifeId, contactId, ...extra }) {
    const { store, clock, me, getSettings, offsetMinutes, budgetTokens } = ctx;
    const scope = store.scoped(lifeId);
    const chatState = composeState({ phone: scope.getPhoneState(), chat: scope.getChatState() });
    const settings = getSettings(), now = clock.now();
    const contact = chatState.contacts[contactId];
    if (!contact) throw new LiveError('unknown', '找不到这位联系人');
    const who = me(lifeId), userLabel = who.name || '用户';
    const { messages } = buildStageMessages({
        featurePersona: brainFeaturePersona(ctx, contact, lifeId), settings, chatState, contactId, userLabel, now, offsetMinutes, budget: budgetTokens, tavernPersona: who.tavernPersona,
        clockInfo: resolvePhoneClock({ worldMode: chatState.worldMode, calendarAnchor: chatState.calendarAnchor, now,
            offsetMinutes }),
        ...extra,
    });
    return { messages, contact, selfNames: [userLabel, myNet(chatState)] };
}

export function createCall(ctx) {
    const { store, kernel, clock, bus, subApi, offsetMinutes, logger = console } = ctx;
    let call = null; // { id, lifeId, contactId, phase:'ringing'|'talking'|'ended', lines, summary, answeredAt, busy, error }
    let turn = null;
    let ring = null; // TA 正打过来：{ lifeId, contactId, msgId, on }，on 之前是在等有没有下一句
    let ringTimer = null;

    const snapshot = () => call && structuredClone(call);
    const changed = () => bus.emit('call:changed', { threadId: call?.contactId, phase: call?.phase });
    const live = id => call && call.id === id && call.phase !== 'ended';
    const record = () => { const { id, contactId, incoming, lines, summary, answeredAt, lastAt, declined, endedAt, endedBy } = call; return { id, contactId, incoming, lines, summary, answeredAt, lastAt, declined, endedAt, endedBy }; };

    function ready() {
        kernel.guard();
        if (!subApi.status({ manual: false }).configured) throw new LiveError('unconfigured', '打电话要先接好模型，去设置里接一下');
    }

    /** 等对方说一轮。失败留在原地，用户可以再试或挂掉。 */
    async function ask(kind) {
        const id = call.id, controller = new AbortController();
        const untrack = kernel.requests.track(controller);
        turn = controller;
        Object.assign(call, { busy: true, error: '', waiting: kind });
        changed();
        try {
            if (bondReason(store.getPhoneState()?.threads[call.contactId]?.bond)) await assertCanChat(ctx, call.contactId, { discover: true, call: true });
            const { messages, contact, selfNames } = stageRequest(ctx, { lifeId: call.lifeId, contactId: call.contactId, mode: 'call', input: kind, rounds: call.lines });
            const result = await subApi.request({ messages, signal: controller.signal, purpose: 'life-call', priority: 'interactive', manual: false });
            if (!live(id) || turn !== controller) return;
            const reply = parseCallReply(result.text, { speaker: contact.name, selfNames });
            if (kind === 'dial' && reply.declined) { call.declined = true; return await finish('ta'); }
            if (!reply.lines.length && !reply.hungUp) throw new LiveError('unknown', '没有收到通话内容，再试一次');
            const now = clock.now();
            call.answeredAt ??= now;
            Object.assign(call, { phase: 'talking', lastAt: now, summary: reply.summary || call.summary, busy: false });
            call.lines.push(...reply.lines);
            if (reply.hungUp) return await finish('ta', speaking(reply.lines));
            await save();
        } catch (error) {
            if (!live(id) || turn !== controller) return;
            call.error = error?.message || '信号断了一下';
        } finally {
            untrack();
            if (turn === controller) turn = null;
            if (call?.id === id && call.phase !== 'ended') { call.busy = false; changed(); }
        }
    }
    const save = () => store.scoped(call.lifeId).mutatePhone(phone => { phone.callNow = record(); });

    async function finish(by = 'me', extra = 0) {
        if (!call || call.phase === 'ended') return snapshot();
        const waiting = turn;
        turn = null;
        const now = clock.now();
        Object.assign(call, { phase: 'ended', busy: false, endedAt: now + extra, endedBy: by });
        waiting?.abort(new LiveError('cancelled', '电话已挂断'));
        const { lifeId, contactId, id } = call, done = record();
        await store.scoped(lifeId).mutatePhone(phone => { settleCall(phone, done, now, offsetMinutes); });
        bus.emit('message:added', { lifeId, threadId: contactId, msgId: id });
        changed();
        return snapshot();
    }

    /** 上次没来得及挂的电话，补成一条记录。 */
    async function recover() {
        const lifeId = store.getLifeId(), left = store.getPhoneState()?.callNow;
        if (lifeId == null || !left || left.id === call?.id && call.phase !== 'ended') return;
        await store.scoped(lifeId).mutatePhone(phone => { if (phone.callNow?.id === left.id) settleCall(phone, left, left.lastAt ?? clock.now(), offsetMinutes); });
        bus.emit('message:added', { lifeId, threadId: left.contactId, msgId: left.id });
    }
    const quietly = promise => void promise.catch(error => logger.warn?.('[蓝图Live] 通话记录没存上', error));

    bus.on('contact:changed', ({ contactId, deleted } = {}) => { if (deleted && live(call?.id) && call.contactId === contactId) quietly(finish()); });

    const missedBy = (thread, msgId) => { const last = thread?.hotMessages.at(-1); return last?.id === msgId && last.kind === 'call' && last.missed && last.from !== 'me'; };
    function silence() {
        kernel.timers.clearTimeout(ringTimer);
        ringTimer = null;
        const was = ring?.on;
        ring = null;
        if (was) bus.emit('call:incoming', { contactId: null });
    }
    bus.on('context:changed', () => {
        silence();
        if (!kernel.isEnabled()) return;
        if (call && call.phase !== 'ended' && call.lifeId !== store.getLifeId()) quietly(finish());
        quietly(recover());
    });

    bus.on('message:added', ({ threadId, msgId }) => {
        const lifeId = store.getLifeId();
        if (ring && ring.contactId !== threadId) return; // 别人的消息不打断这通来电
        silence();
        if (!kernel.isEnabled() || lifeId == null || call && call.phase !== 'ended' || ctx.lifeMeet?.paused?.(lifeId)) return;
        const waiting = () => store.getLifeId() === lifeId && missedBy(store.getPhoneState()?.threads?.[threadId], msgId);
        const who = ctx.getComposedState().contacts[threadId];
        if (!waiting() || !who || who.kind === 'group') return;
        ring = { lifeId, contactId: threadId, msgId, on: false };
        ringTimer = kernel.timers.setTimeout(() => {
            if (!waiting()) return silence();
            ring.on = true;
            bus.emit('call:incoming', { contactId: threadId });
            ringTimer = kernel.timers.setTimeout(silence, RING_FOR);
        }, RING_AFTER);
    });

    const talking = () => {
        ready();
        if (!call || call.phase !== 'talking') throw new LiveError('rejected', '电话已经挂了');
    };
    return {
        /** 进线下模式、切走人生时顺手挂掉。 */
        end: lifeId => call?.lifeId === lifeId ? finish() : undefined,
        api: {
            get: snapshot,
            incoming: () => ring?.on ? { contactId: ring.contactId } : null,
            /** 不接：那条未接来电留在聊天里。 */
            decline: silence,
            async start(contactId) {
                ready();
                const lifeId = store.getLifeId();
                if (bondReason(store.getPhoneState()?.threads[contactId]?.bond)) await assertCanChat(ctx, contactId, { discover: true, call: true });
                const contact = ctx.getComposedState().contacts[contactId];
                if (lifeId == null || !contact || contact.kind === 'group') throw new LiveError('rejected', '现在只能给人生里的联系人打电话');
                if (ctx.lifeMeet?.paused?.(lifeId)) throw new LiveError('rejected', '线下模式进行中，散场之后再打');
                if (ctx.stay?.with(contactId)) throw new LiveError('rejected', '正在一起待着，先结束再打');
                if (call && call.phase !== 'ended') {
                    if (call.contactId === contactId && call.lifeId === lifeId) return snapshot();
                    throw new LiveError('rejected', '还有一通电话没挂');
                }
                const incoming = ring?.on && ring.contactId === contactId && ring.lifeId === lifeId ? ring.msgId : null;
                silence();
                call = { id: incoming ?? makeId('call', clock.now()), lifeId, contactId, incoming: !!incoming, phase: 'ringing', lines: [], summary: '', busy: false, error: '' };
                await ask(incoming ? 'answer' : 'dial');
                return snapshot();
            },
            /** 一句或几句一起说，只请求一次。 */
            async say(texts) {
                talking();
                const said = [texts].flat().map(t => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)).filter(Boolean).slice(0, MAX_LINES);
                if (!said.length || call.busy) return snapshot();
                call.lines.push(...said.map(text => ({ who: 'me', text })));
                await ask('say');
                return snapshot();
            },
            /** 不出声，听 TA 接着说。 */
            async listen() { talking(); if (!call.busy) await ask('listen'); return snapshot(); },
            async retry() {
                ready();
                if (!call || call.phase === 'ended' || call.busy) return snapshot();
                await ask(call.waiting);
                return snapshot();
            },
            hangup: () => finish(),
        },
        module: { id: 'call', activate: () => quietly(recover()), deactivate: async () => { silence(); try { await finish(); } catch (error) { logger.warn?.('[蓝图Live] 通话记录没存上', error); } } },
    };
}
