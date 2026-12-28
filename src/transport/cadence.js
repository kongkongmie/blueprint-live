// 收发节律：2.5s 防抖聚合 -> 一轮一个 turnId -> 单次非流式请求 -> 按字数 0.8–2.5s 分段冒泡。
// 失败：用户原文保留，turn 标 failed；同 turnId 重试，已上屏的气泡（按 bubbleIndex）不重复。
// 关掉总开关（deactivate）：清防抖、中止在途请求、未发出的用户消息标 failed、已拿回的回复立刻无延迟落完。
import { restoreAppNames } from '../social/feed-names.js';
import { LiveError, normalizeError } from '../core/errors.js';
import { makeId } from '../storage/basics.js';

export const bubbleDelay = text => Math.min(2500, Math.max(800, 800 + 50 * String(text ?? '').length));

/**
 * deps（由 core/api.js 提供）：
 *   buildRequest(turn)            -> { messages, maxTokens }
 *   parseReply(text)              -> { bubbles, candidates }
 *   bindTurn(turn)                把 turnId 写到这批用户消息上
 *   markUser(turn, state)         'sent' | 'failed'
 *   addBubble(turn, bubble, i)    幂等落库（按 turnId+bubbleIndex）
 *   addCandidates(turn, candidates)
 *   getChatId()
 */
export function createCadence({ kernel, subApi, getSettings, deps, events, retryDelayMs = 1500 }) {
    const threads = new Map();   // threadId -> { pending[], timer, running, dirty, reserved }
    const turns = new Map();     // turnId -> turn
    const sleepers = new Set();
    const emit = (name, payload) => events.emit(name, payload);
    const state = (id, lifeId = deps.getLifeId?.() ?? null) => {
        const key = JSON.stringify([lifeId, id]);
        let t = threads.get(key);
        if (!t) threads.set(key, (t = { id, lifeId, pending: [], timer: null, running: null, dirty: false }));
        return t;
    };

    // 新档与旧档会共用 threadId。过期防抖批次不混进新档，原档已把对应消息标为可重试。
    const switched = turn => turn.detached || (deps.inSave && !deps.inSave(turn));
    function pendingState(id) {
        const t = state(id);
        const saveId = deps.getSaveId?.(id);
        if (t.saveId !== saveId) {
            kernel.timers.clearTimeout(t.timer);
            t.timer = null;
            if (t.running) {
                t.running.detached = true;
                t.running.cancelled = true;
                t.running.controller?.abort();
            }
            t.pending.length = 0;
            t.poked = false;
            t.saveId = saveId;
        }
        return t;
    }

    function sleep(ms, turn) {
        return new Promise(resolve => {
            if (turn?.cancelled) return resolve(false);
            const rec = { resolve, turn };
            const timer = kernel.timers.setTimeout(() => { sleepers.delete(rec); resolve(true); }, ms);
            rec.timer = timer;
            sleepers.add(rec);
        });
    }
    /** 只叫醒这一轮的等待；别人还在等的重试和气泡不动。 */
    function wake(turn) { for (const s of [...sleepers]) if (!turn || s.turn === turn) { kernel.timers.clearTimeout(s.timer); sleepers.delete(s); s.resolve(false); } }

    async function playBubbles(turn, bubbles) {
        for (let i = 0; i < bubbles.length; i++) {
            if (i < turn.shown) continue; // 重试时跳过已上屏的
            const b = bubbles[i];
            if (!turn.cancelled && b.kind !== 'avatarChoice') {
                emit('message:typing', { threadId: turn.threadId, contactIds: [turn.threadId], typing: true });
                await sleep(b.kind === 'sticker' ? 900 : bubbleDelay(b.text), turn);
            }
            if (turn.bindChatId != null && deps.getChatId() !== turn.bindChatId) { turn.interrupted = true; break; }
            if (switched(turn)) break;
            await deps.addBubble(turn, b, i);
            turn.shown = i + 1;
        }
        emit('message:typing', { threadId: turn.threadId, contactIds: [turn.threadId], typing: false });
    }

    async function execute(turn) {
        const max = turn.maxRetries ?? 1;
        const setStatus = (status, error) => { turn.status = status; turn.error = error; emit('turn:status', { turnId: turn.turnId, threadId: turn.threadId, status, error: error ? { kind: error.kind, message: error.message, hint: error.hint, route: error.route } : undefined }); };
        if (!turn.bound) { turn.bound = true; try { await deps.bindTurn(turn); } catch (err) { kernel.logger.warn?.('[蓝图Live] 绑定 turn 失败', err); } }
        setStatus('sending');
        turn.controller = new AbortController();
        let reply = turn.reply;
        for (let attempt = 0; !reply; attempt++) {
            try {
                if (turn.cancelled) throw new LiveError('cancelled', '已取消', { cause: turn.cancelReason });
                if (switched(turn)) return;
                const req = await deps.buildRequest(turn);
                if (switched(turn)) return;
                const res = await subApi.request({ ...req, signal: turn.controller.signal, purpose: 'live-chat', priority: 'interactive', manual: !req.forceSubApi });
                const parsed = deps.parseReply(restoreAppNames(res.text, turn.promptMeta?.feedNames), turn);
                if (!parsed.bubbles.length && !parsed.candidates.length && !parsed.bondAct && !parsed.own) throw new LiveError('empty', parsed.message ?? '模型没有给出可显示的内容', { route: res.route });
                reply = turn.reply = { ...parsed, route: res.route, text: parsed.cleanText ?? res.text, usage: res.usage };
            } catch (e) {
                if (switched(turn)) return;
                const error = normalizeError(e, { signal: turn.controller.signal });
                turn.attempts = attempt + 1;
                if (error.retryable && attempt < max && !turn.cancelled && kernel.isEnabled()) {
                    if (await sleep(retryDelayMs, turn)) continue;
                }
                setStatus('failed', error);
                try { await deps.markUser(turn, 'failed'); } catch (err) { kernel.logger.warn?.('[蓝图Live] 标记未送达失败', err); }
                return;
            }
        }
        if (switched(turn)) return;
        try { await deps.markUser(turn, 'sent'); } catch (err) { kernel.logger.warn?.('[蓝图Live] 标记已送达失败', err); }
        if (switched(turn)) return;
        if (reply.candidates.length) { try { await deps.addCandidates(turn, reply.candidates); } catch (err) { kernel.logger.warn?.('[蓝图Live] 约定候选落库失败', err); } }
        await playBubbles(turn, reply.bubbles);
        if (!switched(turn) && !turn.interrupted && !turn.cancelled) {
            try { await deps.afterBubbles?.(turn); }
            catch (err) { kernel.logger.warn?.('[蓝图Live] 保存好友关系失败', err); }
        }
        setStatus('done');
    }

    async function run(threadId, turn) {
        const t = state(threadId, turn.lifeId ?? null);
        t.running = turn;
        try { await execute(turn); } finally {
            t.running = null;
            if ((t.pending.length || t.poked) && t.dirty && kernel.isEnabled()) { t.dirty = false; flush(threadId, t); }
        }
    }

    function flush(threadId, t = pendingState(threadId)) {
        kernel.timers.clearTimeout(t.timer); t.timer = null;
        if (!t.pending.length && !t.poked) return t.running ?? Promise.resolve();
        if (t.running) { t.dirty = true; return t.running; }
        const bindChatId = deps.getBindChatId?.(threadId) ?? null;
        const poked = !!t.poked;
        t.poked = false;
        const turn = { turnId: makeId('turn', kernel.clock.now()), threadId, lifeId: t.lifeId, saveId: t.saveId, chatId: t.lifeId ?? deps.getChatId(), bindChatId, poked, userMsgIds: t.pending.splice(0), status: 'sending', shown: 0, attempts: 0, cancelled: false };
        turns.set(turn.turnId, turn);
        if (turns.size > 50) turns.delete(turns.keys().next().value);
        return run(threadId, turn);
    }

    return {
        /** 用户消息已落库后调用；返回的 Promise 不用等（回复由事件通知）。 */
        submit(threadId, msgId, { immediate = false, poke = false } = {}) {
            kernel.guard();
            const t = pendingState(threadId);
            t.pending.push(msgId);
            if (poke) t.poked = true;
            kernel.timers.clearTimeout(t.timer); t.timer = null;
            const debounceMs = getSettings().rules.debounceMs;
            if (immediate || t.pending.length >= 8 || debounceMs === 0) return flush(threadId);
            t.timer = kernel.timers.setTimeout(() => { t.timer = null; flush(threadId, t); }, debounceMs);
            emit('turn:debouncing', { threadId, pending: t.pending.length, debounceMs });
            return Promise.resolve();
        },
        /** 手动发送：整批用户消息（已落库）立刻交给模型；上一轮还在跑就排队紧跟。 */
        submitBatch(threadId, msgIds, { poke = false } = {}) {
            kernel.guard();
            const t = pendingState(threadId);
            kernel.timers.clearTimeout(t.timer); t.timer = null;
            for (const id of msgIds) if (!t.pending.includes(id)) t.pending.push(id);
            if (poke) t.poked = true;
            return flush(threadId);
        },
        flush,
        /** 同 turnId 重试：spec = { turnId, userMsgIds, poked? }。已有 turn 记录则沿用（含已上屏气泡数与已拿回的回复）。 */
        retry(threadId, spec) {
            kernel.guard();
            const t = pendingState(threadId);
            if (t.running) {
                // 正在回别的话：排到这一轮后面，不然这几条会一直停在「发送中」。
                const busy = t.running.turnId === spec.turnId ? [] : spec.userMsgIds.filter(id => !t.running.userMsgIds.includes(id) && !t.pending.includes(id));
                if (busy.length) { t.pending.push(...busy); t.poked ||= !!spec.poked; t.dirty = true; }
                return t.running;
            }
            const bindChatId = spec.bindChatId ?? deps.getBindChatId?.(threadId) ?? null;
            let turn = turns.get(spec.turnId);
            if (!turn) {
                turn = { turnId: spec.turnId, threadId, lifeId: t.lifeId, saveId: t.saveId, chatId: t.lifeId ?? deps.getChatId(), bindChatId, poked: !!spec.poked, userMsgIds: [...spec.userMsgIds], status: 'sending', shown: spec.shown ?? 0, attempts: 0, cancelled: false };
                turns.set(turn.turnId, turn);
            }
            Object.assign(turn, { detached: false, cancelled: false, chatId: t.lifeId ?? deps.getChatId(), bindChatId, ...(spec.poked ? { poked: true } : {}) });
            return run(threadId, turn);
        },
        /** 取消该线程：清防抖、中止在途请求；还没发出的消息标未送达。 */
        async cancel(threadId, reason, t = pendingState(threadId)) {
            kernel.timers.clearTimeout(t.timer); t.timer = null;
            t.poked = false;
            if (t.running) { t.running.cancelled = true; t.running.cancelReason = reason; t.running.controller?.abort(reason); wake(t.running); }
            if (t.pending.length) {
                const ids = t.pending.splice(0);
                const turn = { turnId: makeId('turn', kernel.clock.now()), threadId, lifeId: t.lifeId, saveId: t.saveId, chatId: t.lifeId ?? deps.getChatId(), userMsgIds: ids };
                turns.set(turn.turnId, turn);
                turn.bound = true;
                await deps.bindTurn(turn);
                await deps.markUser(turn, 'failed');
                emit('turn:status', { turnId: turn.turnId, threadId, status: 'failed', error: { kind: 'cancelled', message: '已取消' } });
            }
        },
        /** 取消并等它真的停下，之后才能安全删掉这个线程。 */
        async drop(threadId, reason) {
            const t = pendingState(threadId);
            await this.cancel(threadId, reason, t);
            await t.running;
        },
        async cancelLife(lifeId) {
            const reason = new Error('线下模式进行中，暂时不能发手机消息');
            await Promise.all([...threads.values()].filter(t => t.lifeId === lifeId).map(async t => {
                await this.cancel(t.id, reason, t);
                await t.running;
            }));
        },
        syncSaves() { for (const t of threads.values()) if (t.lifeId == null) pendingState(t.id); },
        getTurn: id => turns.get(id) ?? null,
        inFlight: () => [...threads.values()].filter(t => t.running).length,
        pendingCount: threadId => state(threadId).pending.length,

        // kernel 模块接口
        id: 'cadence',
        async deactivate() {
            for (const t of threads.values()) { try { await this.cancel(t.id, new Error('Live 已关闭'), t); } catch (e) { kernel.logger.warn?.('[蓝图Live] 取消线程出错', e); } }
            wake();
        },
    };
}
