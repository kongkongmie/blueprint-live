import { meetAvatar, meetLife } from '../../storage/life-chats.js';
import { decideNote, putNote } from '../../memory/notebook.js';
import { VIEW, lifeMeetError, sameChat, chatExists, forgetMissingChat, clone, clean } from './meet-shared.js';

const DIGEST_WAIT = 90_000; // 散场时等总结最多这么久

export function createMeetCloseout({ st, kernel, store, bus, clock, state }, controls, { collect }, { syncSavedRows, rollback }, { removeLocked, collectLocked }) {
    const { rows, checkSession, checkReadySession, clear, bound, persist, restore, finish, requireHost, lock, read, pause, emit, current, verifyOwner } = controls;

    async function close({ sessionId }, useDigest) {
        await controls.verifyOwner();
        if (useDigest) checkSession(sessionId);
        state.opening = true;
        try {
            await controls.verifyOwner(true);
            if (!await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            if (state.session.chatKey && !await chatExists(st, state.session.chatKey)) return await finishReturn(true);
            await verifyOwner(true);
            checkReadySession();
            clear();
            const segments = await collect(true);
            const visible = segments.filter(segment => !rows()[segment.floor]?.is_system);
            if (!visible.length && !useDigest) {
                const result = await removeLocked(state.session);
                return { ...await finishReturn(false), ...result };
            }
            bound();
            // 全是长文：每段自带摘要，接起来就行。有对戏：整段对话压成一则总结，没写成就用现有的。
            const digest = useDigest && visible.some(s => s.kind === 'stage') && await state.digest?.({ signal: AbortSignal.timeout(DIGEST_WAIT) }).catch(() => '');
            kernel.guard();
            bound();
            const summary = digest || visible.map(s => s.capsule).filter(Boolean).join('\n');
            const last = visible.at(-1);
            const spoken = last?.stage?.reply?.flatMap(item => item.beats ?? []).find(beat => beat.kind !== 'think')?.text;
            const excerpt = clean(spoken || last?.display).match(/[^。！？!?\r\n]+[。！？!?]?/)?.[0].trim().slice(0, 100) ?? '';
            const text = summary || excerpt;
            const capsule = text ? { text, ...(!summary && { excerpt: true }), firstFloor: visible[0].userIndex, lastFloor: last.floor,
                candidates: visible.map(({ floor, swipeId }) => ({ floor, swipeId })) } : null;
            await controls.verifyOwner(true);
            await store.mutateSettings(settings => {
                const life = meetLife(settings, state.session.lifeId);
                life.meets ??= {};
                const record = life.meets[sessionId] ??= { id: sessionId, contactId: state.session.contactId, kind: state.session.kind ?? 'novel', place: '', sky: '' };
                Object.assign(record, { segments, summary, excerpt: summary ? '' : excerpt });
            });
            if (capsule) {
                const { lifeId, contactId } = state.session;
                const at = clock.now();
                await controls.verifyOwner(true);
                await store.scoped(lifeId).mutatePhone(phone => {
                    const thread = phone.threads[contactId];
                    if (thread.hotMessages.some(m => m.id === sessionId)) return;
                    thread.hotMessages.push({ id: sessionId, from: contactId, kind: 'text', text, capsule, createdAt: at,
                        visibility: 'private', deliveryState: 'read', origin: 'live' });
                    thread.lifeMeetLastAt = at;
                    if (summary) {
                        const note = { category: '经历', text: text.slice(0, 240) };
                        if (decideNote(thread.notebook ?? [], note).action === 'ADD') {
                            putNote(thread, note, 'life-meet', at).meetSessionId = sessionId;
                        }
                    }
                });
                bus.emit('message:added', { lifeId, threadId: contactId, messageId: sessionId });
            }
            state.session.leaving = true;
            persist();
            await resumePhone();
            await restore();
            await controls.verifyOwner();
            finish();
            return { restored: true, capsule };
        } finally { state.opening = false; }
    }

    async function resumePhone() {
        const at = clock.now();
        await controls.verifyOwner(true);
        await store.scoped(state.session.lifeId).mutatePhone(phone => {
            for (const planned of phone.plannedMessages ?? []) {
                if (planned.scheduledAt <= at && ['pending', 'needs_rewrite'].includes(planned.status)) planned.status = 'voided';
            }
            if (phone.realtime) {
                phone.realtime.lastSeenAt = at;
                phone.realtime.lastTickAt = at;
            }
        });
    }

    async function finishReturn(missing) {
        const { lifeId, contactId, chatKey, pending, restoredText } = state.session;
        await restore();
        if (missing) {
            // 文件已不在，内存楼层也不能用来覆盖已保存的场次。
            await verifyOwner(true);
            await store.mutateSettings(settings => forgetMissingChat(meetLife(settings, lifeId), lifeId, contactId, chatKey));
        }
        await resumePhone();
        await verifyOwner(true);
        finish();
        return { restored: true, text: pending?.text ?? restoredText };
    }

    async function recover({ action = 'rollback' } = {}) {
        kernel.guard();
        requireHost();
        if (state.opening || state.job) throw lifeMeetError('HOST_BUSY', '操作进行中');
        state.opening = true;
        try {
            if (!state.session) {
                await lock();
                try {
                    await controls.verifyOwner();
                    state.session = read();
                } catch (error) {
                    state.release(); state.release = null;
                    throw error;
                }
                if (!state.session) { state.release(); state.release = null; return null; }
            }
            await controls.verifyOwner(true);
            if (!await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            if (!['return', 'collect', 'discard', 'rollback'].includes(action)) throw lifeMeetError('INVALID_ACTION', '未知恢复操作');
            const missing = state.session.chatKey && !await chatExists(st, state.session.chatKey);
            const collectAndReturn = action === 'collect' || action === 'return' && !missing;
            if (state.session.leaving) return await finishReturn(missing);
            const saved = meetLife(store.getSettings(), state.session.lifeId)?.meets?.[state.session.sessionId];
            if (collectAndReturn && missing && saved?.segments?.length) {
                const capsule = await collectLocked(state.session);
                return { ...await finishReturn(true), capsule };
            }
            if (action === 'discard' || collectAndReturn && missing) {
                const result = await removeLocked(state.session);
                return { ...await finishReturn(missing), ...result };
            }
            if (missing) return await finishReturn(true);
            const continueOrCollect = async () => collectAndReturn
                ? close({ sessionId: state.session.sessionId }, false)
                : status();
            await verifyOwner(true);
            if (!collectAndReturn && state.retryCommit && state.session.pending) {
                try { await state.retryCommit(); }
                catch (error) {
                    error.recoveryRequired = true;
                    error.text = state.session.pending?.text;
                    controls.notify('failed', { code: error.code, message: error.message, text: error.text, recoveryRequired: true });
                    throw error;
                }
                emit('recovered');
                return { ...await status(), phase: 'ready' };
            }
            if (!state.session.chatKey) {
                const record = meetLife(store.getSettings(), state.session.lifeId)?.meets?.[state.session.sessionId];
                if (!record) { finish(); return { restored: true }; }
                state.localRows = clone(record.rows ?? []);
                const pending = state.session.pending;
                if (pending && record.committedTurn !== pending.id) state.session.restoredText = pending.text;
                delete state.session.pending;
                state.session.start = 0;
                ({ intent: state.session.intent, place: state.session.place, kind: state.session.kind, sky: state.session.sky, length: state.session.length } = record);
                persist();
                pause();
                state.segments = await collect();
                emit('recovered');
                return await continueOrCollect();
            }
            const life = meetLife(store.getSettings(), state.session.lifeId);
            const binding = life?.dedicatedChats?.[state.session.contactId];
            if (!sameChat(binding, state.session.chatKey) || meetAvatar(life, state.session.contactId) !== state.session.chatKey.avatar) {
                throw lifeMeetError('CHAT_CHANGED', '专属聊天绑定已变化，请回到原聊天');
            }
            await st.open(state.session.chatKey, () => verifyOwner(true));
            bound();
            let text = state.session.restoredText;
            if (state.session.pending) {
                try {
                    const pending = state.session.pending;
                    // 重新载入后，以持久化尾楼为准；角色已选中时，宿主仍可能在初始化内存楼层。
                    await syncSavedRows(pending);
                    text = await rollback(pending);
                }
                catch (error) { error.text = state.session.pending.text; throw error; }
            }
            await controls.verifyOwner(true);
            if (state.session.start == null) state.session.start = rows().length;
            persist();
            pause();
            state.segments = await collect();
            emit('recovered');
            return { ...await continueOrCollect(), text };
        } finally { state.opening = false; }
    }

    async function status() {
        const active = state.session && controls.observed() === state.session;
        const s = active ? state.session : await controls.readFresh();
        if (!s) return { phase: 'idle', segments: [] };
        const view = active ? null : await controls.readFresh(VIEW);
        return { sessionId: s.sessionId, lifeId: s.lifeId, contactId: s.contactId, chatKey: s.chatKey,
            phase: (active ? state.job?.phase : null) ?? (!active || s.pending || s.leaving || s.chatKey && !sameChat(current(), s.chatKey) ? 'recovery' : 'ready'), text: s.restoredText,
            intent: s.intent, place: s.place, sky: s.sky, kind: s.kind, ...(s.visit && { visit: true }),
            segments: active && !s.pending && (!s.chatKey || sameChat(current(), s.chatKey)) ? await collect()
                : (view?.sessionId === s.sessionId && view.segments?.length ? view.segments // 旁观的页面以刚读到的为准，自己的存档可能还停在开场
                    : meetLife(store.getSettings(), s.lifeId)?.meets?.[s.sessionId]?.segments) ?? [] };
    }

    return { leave: args => close(args, true), recover, status };
}
