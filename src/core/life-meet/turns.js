import { takeBond } from '../../memory/bond-lines.js';
import { meetLife } from '../../storage/life-chats.js';
import { fillNames } from '../../memory/macros.js';
import { renderTemplate, resolvePrompt } from '../../memory/prompts.js';
import { readStage } from '../../memory/stage-format.js';
import { splitNovel } from '../../memory/novel-format.js';
import { MARK, lifeMeetError, sameChat, clone, startsMeet, trimmed } from './meet-shared.js';

export function createMeetTurns({ me, host, st, kernel, store, bond, clock, uuid, state }, controls, journal, view, { generate }) {
    const { rows, current, emit, clear, check, persist, requireHost, bound, canNovel, refresh } = controls;
    const { mark, tagged, assertTurn, saveTurn, rollback } = journal;
    const { segment, collect } = view;

    async function run(p, execute, { generate = false } = {}) {
        state.session.pending = p;
        delete state.session.restoredText;
        persist();
        const active = { stopped: false, phase: generate ? 'generating' : 'saving' };
        state.job = active;
        let releaseControls;
        const check = () => assertTurn(p);
        active.done = (async () => {
            try {
                releaseControls = st.guardControls?.(() => state.job === active);
                emit('started');
                const index = await execute(check);
                check();
                active.phase = 'saving';
                if (active.stopped) throw lifeMeetError('STOPPED', '已停止');
                kernel.guard();
                const row = rows()[index];
                if (!row || row.is_user || row.is_system || !row.mes?.trim() || index !== rows().length - 1) {
                    throw lifeMeetError('UPSTREAM_ERROR', '没有收到完整正文');
                }
                mark(row, p, 'reply');
                if (active.storyOpening && !p.action && tagged(rows()[p.index], p, 'user')) {
                    rows()[p.index].extra.blueprintLiveStoryOpening = true;
                }
                const relation = takeBond(row.mes);
                const restored = row.extra.blueprintLiveBondRestore || relation.act?.kind === 'restore';
                const previous = p.before?.extra;
                const { lifeId, contactId } = state.session;
                const currentBond = restored && meetLife(store.getSettings(), lifeId)?.phone.threads?.[contactId]?.bond;
                const baseline = previous?.blueprintLiveBondBaseline ?? (restored && currentBond?.theirs !== 'ok' && currentBond
                    ? { theirs: currentBond.theirs, until: currentBond.until, found: currentBond.found } : null);
                row.mes = trimmed(relation.text);
                if (!row.mes) throw lifeMeetError('EMPTY_REPLY', '没有收到完整正文');
                if (row.swipes) row.swipes[row.swipe_id ?? 0] = row.mes;
                if (baseline) Object.assign(row.extra, { blueprintLiveBondBaseline: baseline, blueprintLiveBondRestore: !!restored });
                if (row.swipe_info?.[row.swipe_id ?? 0]) row.swipe_info[row.swipe_id ?? 0].extra = clone(row.extra);
                check();
                const result = await segment(index);
                const preparedRows = rows();
                const preparedTail = JSON.stringify(preparedRows.slice(p.index));
                const commit = async () => {
                    check();
                    if (rows() !== preparedRows || JSON.stringify(rows().slice(p.index)) !== preparedTail) {
                        throw lifeMeetError('RECOVERY_REQUIRED', '正文尾楼已变化，请先核对酒馆里的正文');
                    }
                    await saveTurn(p);
                    const saved = await collect(true);
                    await controls.verifyOwner(true);
                    await store.mutateSettings(settings => {
                        const record = meetLife(settings, state.session.lifeId)?.meets?.[state.session.sessionId];
                        if (!record) return;
                        record.segments = saved;
                        if (!state.session.chatKey) Object.assign(record, { rows: clone(rows()), committedTurn: p.id });
                    });
                    check();
                    if (baseline && restored && !previous?.blueprintLiveBondRestore) await bond?.applyTheirs(contactId, { theirs: 'ok' }, lifeId);
                    if (baseline && !restored && previous?.blueprintLiveBondRestore) await bond?.applyTheirs(contactId, { ...baseline, undoRestore: true }, lifeId);
                    state.segments = [...state.segments.filter(s => s.floor !== index), result];
                    delete state.session.pending;
                    persist();
                    state.retryCommit = null;
                    emit('committed', { turnId: p.id, segment: result });
                    return result;
                };
                state.retryCommit = commit;
                return await commit();
            } catch (error) {
                const code = active.stopped ? 'STOPPED' : error.code ?? 'UPSTREAM_ERROR';
                let failure = lifeMeetError(code, error.message);
                const interrupted = ['SAVE_OWNER', 'OWNER_UNKNOWN', 'WRITER_BUSY'].includes(code);
                try {
                    if (interrupted) failure.recoveryRequired = true;
                    else { state.retryCommit = null; await rollback(p); }
                }
                catch (rollbackError) {
                    failure = rollbackError;
                    failure.recoveryRequired = true;
                }
                failure.text = p.text;
                (interrupted ? controls.notify : emit)(failure.code === 'STOPPED' ? 'stopped' : 'failed', {
                    turnId: p.id, code: failure.code, message: failure.message, text: p.text, recoveryRequired: !!failure.recoveryRequired,
                });
                throw failure;
            } finally {
                clear();
                releaseControls?.();
                state.job = null;
            }
        })();
        return active.done;
    }

    function openingInput(text) {
        if (trimmed(text)) return trimmed(text);
        if (!startsMeet(rows(), state.session.start, rows().length)) {
            throw lifeMeetError('EMPTY_TEXT', '请输入可发送的正文');
        }
        const { intent, lifeId, contactId } = state.session;
        const settings = store.getSettings();
        const charName = meetLife(settings, lifeId).phone.contacts[contactId].name;
        const userName = me(lifeId).name;
        const template = resolvePrompt(intent ? 'offline_open_intent' : 'offline_open_continue', settings).text;
        return renderTemplate(fillNames(template, { charName, userName }), { charName, intent });
    }

    async function send({ sessionId, text }) {
        await controls.verifyOwner();
        check(sessionId);
        if (state.session.visit && rows().length === state.session.start) return openVisit({ sessionId });
        if (!state.session.chatKey && canNovel()) {
            state.localNovel.requireRoute();
            return appendPair({ sessionId, text, produce: (signal, index, onText, input) =>
                state.localNovel.produce({ text: input, index, signal, onText }) });
        }
        if (!state.session.chatKey) throw lifeMeetError('CARD_MISSING', '联系人没有可用角色卡');
        const input = openingInput(text);
        const p = { id: uuid(), index: rows().length, text: String(text ?? '') };
        return run(p, async assertTurn => {
            if (state.session.chatKey && !await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            assertTurn();
            const stopSent = host.on(host.eventTypes.MESSAGE_SENT, index => {
                const row = rows()[index];
                if (sameChat(current(), state.session.chatKey) && state.session.pending?.id === p.id && index === p.index && row?.is_user) {
                    p.nativeUser = JSON.stringify(row);
                    persist();
                    mark(row, p, 'user');
                }
            });
            try { await st.send(input, me(state.session.lifeId).name); } finally { stopSent(); }
            assertTurn();
            if (rows().length !== p.index + 1 || !tagged(rows()[p.index], p, 'user')) throw lifeMeetError('RECOVERY_REQUIRED', '用户楼未能绑定轮次');
            rows()[p.index].extra.blueprintLiveMeetText = p.text;
            await saveTurn(p);
            assertTurn();
            if (state.job.stopped) throw lifeMeetError('STOPPED', '已停止');
            const result = await generate(p, p.index + 1, () => st.generate());
            if (!result || state.job.upstreamStopped) throw lifeMeetError('UPSTREAM_ERROR', '上游未完成生成');
            return p.index + 1;
        }, { generate: true });
    }

    /** 对戏的一次副 API 请求：停止与关总开关走这里的信号，不碰酒馆生成。 */
    async function ask(p, produce, assertTurn) {
        const controller = new AbortController();
        const active = state.job;
        active.abort = () => controller.abort();
        const made = await produce(controller.signal, p.index, text => {
            if (state.job === active && !active.stopped) emit('text', { text: splitNovel(text).body });
        });
        assertTurn();
        if (active.stopped) throw lifeMeetError('STOPPED', '已停止');
        return made;
    }

    function addCandidate(row, made, p) {
        const at = row.swipe_id ?? 0;
        row.swipes ??= [row.mes];
        row.swipe_info ??= [];
        row.swipes[at] = row.mes;
        row.swipes.forEach((_, i) => { mark(row.swipe_info[i] ??= { send_date: row.send_date }, p, 'reply'); });
        row.swipe_info[at].extra = clone(row.extra);
        row.mes = made.mes;
        row.extra = made.extra;
        row.send_date = new Date(clock.now()).toISOString();
        mark(row, p, 'reply');
        row.swipes.push(row.mes);
        row.swipe_id = row.swipes.length - 1;
        row.swipe_info[row.swipe_id] = { send_date: row.send_date, extra: clone(row.extra) };
    }

    async function change({ sessionId, action, produce }) {
        await controls.verifyOwner();
        check(sessionId);
        const index = rows().length - 1;
        const row = rows()[index];
        if (index < state.session.start || row?.extra?.[MARK]?.role !== 'reply') throw lifeMeetError('STALE_REPLY', '没有可切换的正文');
        const count = row.swipes?.length ?? 1;
        const selected = row.swipe_id ?? 0;
        if (action === 'left' && selected === 0 || action === 'right' && selected + 1 >= count) throw lifeMeetError('SWIPE_BOUNDARY', '没有更多候选');
        if (!['left', 'right', 'add'].includes(action)) throw lifeMeetError('INVALID_ACTION', '未知候选操作');
        if (action === 'add' && readStage(row) && !produce) throw lifeMeetError('INVALID_ACTION', '对戏段请用 changeStage 换一版');
        if (action === 'add' && !produce && !state.session.chatKey && canNovel()) {
            state.localNovel.requireRoute();
            produce = (signal, _, onText) => state.localNovel.produce({
                text: index === state.session.start && state.session.visit ? '' : rows()[index - 1]?.mes,
                index: index === state.session.start && state.session.visit ? index : index - 1, signal, onText,
            });
        }
        const p = { id: uuid(), index, action, before: clone(row) };
        return run(p, async assertTurn => {
            if (state.session.chatKey && !await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            assertTurn();
            if (rows()[index] !== row || rows().length !== index + 1) throw lifeMeetError('STALE_REPLY', '正文尾楼已变化');
            mark(row, p, 'reply');
            for (const info of row.swipe_info ?? []) if (info) mark(info, p, 'reply');
            await saveTurn(p);
            assertTurn();
            if (produce) {
                const made = await ask(p, produce, assertTurn);
                if (rows()[index] !== row || rows().length !== index + 1) throw lifeMeetError('STALE_REPLY', '正文尾楼已变化');
                addCandidate(row, made, p);
                await refresh();
            } else if (action === 'add') {
                for (let step = selected; step < count - 1; step++) {
                    assertTurn();
                    await st.swipe('right', index);
                    if (rows()[index].swipe_id !== step + 1) throw lifeMeetError('STALE_REPLY', '候选未切换');
                }
                await generate(p, index, () => st.swipe('right', index));
                if (state.job.upstreamStopped || rows()[index]?.swipes?.length !== count + 1 || !rows()[index]?.mes?.trim()) throw lifeMeetError('UPSTREAM_ERROR', '新候选未完成');
            } else {
                if (!state.session.chatKey) {
                    row.swipe_id = selected + (action === 'left' ? -1 : 1);
                    row.mes = row.swipes[row.swipe_id];
                    row.extra = clone(row.swipe_info[row.swipe_id].extra);
                } else await st.swipe(action, index);
                if (rows()[index]?.swipe_id !== selected + (action === 'left' ? -1 : 1)) {
                    throw lifeMeetError('STALE_REPLY', '候选未切换');
                }
            }
            return index;
        }, { generate: action === 'add' });
    }

    async function stop({ sessionId }) {
        kernel.guard();
        requireHost();
        if (state.session?.sessionId !== sessionId || state.job?.phase !== 'generating') throw lifeMeetError('NO_GENERATION', '没有可停止的生成');
        const active = state.job;
        active.stopped = true;
        bound();
        if (active.abort) active.abort();
        else if (state.session.chatKey) await st.stop();
        try { await active.done; } catch (error) {
            if (error.code !== 'STOPPED') throw error;
            return { stopped: true, rollback: true, text: error.text };
        }
        return { stopped: false };
    }

    async function openVisit({ sessionId, produce }) {
        if (!produce && !state.session.chatKey) {
            state.localNovel.requireRoute();
            produce = (signal, index, onText) => state.localNovel.produce({ text: '', index, signal, onText });
        }
        if (produce) return appendPair({ sessionId, produce, opening: true });
        await controls.verifyOwner();
        check(sessionId);
        const p = { id: uuid(), index: rows().length, opening: true };
        return run(p, async () => {
            if (!await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            await generate(p, p.index, () => st.generate());
            if (state.job.upstreamStopped) throw lifeMeetError('STOPPED', '已停止');
            return p.index;
        }, { generate: true });
    }

    async function appendPair({ sessionId, text, user: makeUser, produce, opening = false }) {
        await controls.verifyOwner();
        check(sessionId);
        const input = opening ? '' : openingInput(text);
        const p = { id: uuid(), index: rows().length, text: String(text ?? ''), ...(opening && { opening }) };
        return run(p, async assertTurn => {
            if (state.session.chatKey && !await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            assertTurn();
            const mine = typeof makeUser === 'function' ? makeUser(input) : makeUser;
            const made = await ask(p, (signal, index, onText) => produce(signal, index, onText, mine?.mes ?? input), assertTurn);
            if (rows().length !== p.index) throw lifeMeetError('STALE_REPLY', '正文尾楼已变化');
            const send_date = new Date(clock.now()).toISOString();
            const user = { name: mine?.name ?? '你', is_user: true, is_system: false, send_date, mes: mine?.mes ?? input,
                extra: { ...mine?.extra, blueprintLiveMeetText: p.text } };
            const ai = { name: state.session.chatKey ? current().charName : meetLife(store.getSettings(), state.session.lifeId).phone.contacts[state.session.contactId].name, is_user: false, is_system: false, send_date, mes: made.mes,
                swipes: [made.mes], swipe_id: 0, extra: made.extra };
            mark(user, p, 'user');
            mark(ai, p, 'reply');
            ai.swipe_info = [{ send_date, extra: clone(ai.extra) }];
            if (!opening) rows().push(user);
            rows().push(ai);
            await refresh();
            return p.index + Number(!opening);
        }, { generate: true });
    }

    return { send, change, stop, appendPair, openVisit };
}
