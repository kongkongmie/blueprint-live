import { newId } from './uuid.js';
import { meetAvatar } from '../storage/life-chats.js';
import { parseMeowFM } from '../memory/context-reader.js';
import { selectVisibleContext } from './visibility.js';
import { composeState } from './state-view.js';
import { resolveContactProfile } from '../memory/card-cleaner.js';
import { renderTemplate, resolvePrompt } from '../memory/prompts.js';
import { personaOf, putNote } from '../memory/notebook.js';
import { fillNames } from '../memory/macros.js';
import { STAGE_KEY, readStage, scrubStage, stageItems } from '../memory/stage-format.js';

const PROMPT = 'blueprint-live-life-meet';
const JOURNAL = 'blueprint-live-life-meet-v1';
const VIEW = JOURNAL + ':view';
const MARK = 'blueprintLiveMeet';
const SAVE_BACKOFF_MS = [0, 40, 100];
export const lifeMeetError = (code, message) => Object.assign(new Error(message), { code });
export const sameChat = (a, b) => !!a?.avatar && a.avatar === b?.avatar && a.chatId === b.chatId;
const clone = value => JSON.parse(JSON.stringify(value));
const trimmed = text => String(text ?? '').trim();
const clean = text => trimmed(text).replace(/<(think|thinking|Preprint|ECoT|meow_FM|status|status_bar|statusbar|状态栏)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '').trim();

export { clean as cleanMeetText };

export function createLifeMeet({ me, host, kernel, store, bus, clock, scheduler, stopPhone = async () => {} }) {
    const st = host.lifeMeet;
    const win = host.window;
    const uuid = () => newId();
    // 无卡场次使用独立楼层，沿用轮次解析与候选逻辑。
    let localRows = [], localNovel;
    const canNovel = () => !!(localNovel && host.capabilities?.localNovel);
    const rows = () => session?.chatKey === null ? localRows : host.getChat();
    const refresh = () => session.chatKey ? st.refresh() : undefined;
    const current = () => host.getHomeChatRef?.();
    function read() {
        try { return JSON.parse((st ? win?.localStorage?.getItem(JOURNAL) : null) ?? 'null'); }
        catch { return null; }
    }
    let session, job, opening = false, release, off = [], segments = [];
    const persist = () => win.localStorage.setItem(JOURNAL, JSON.stringify(session));
    const clear = () => st?.prompt(PROMPT, '');
    const emit = (name, data = {}) => {
        const payload = { sessionId: session?.sessionId, turnId: session?.pending?.id, ...data };
        if (session) {
            win.localStorage.setItem(VIEW, JSON.stringify({
                sessionId: session.sessionId, segments, event: name, payload,
            }));
        }
        bus.emit('lifeMeet:' + name, payload);
    };
    const pause = () => scheduler.syncHeartbeat();
    const paused = id => id != null && (session ?? read())?.lifeId === id;
    const frozen = id => paused(id) ? (session ?? read()).at : clock.now();

    function requireHost() {
        const fullscreen = win?.location?.hash?.slice(1).split('&').includes('bp-live=1');
        if (!st || host.capabilities?.dedicatedMeet !== false && (fullscreen || win.documentPictureInPicture?.window)) {
            throw lifeMeetError('HOST_ONLY', '请在酒馆宿主页操作');
        }
    }

    async function lock() {
        kernel.guard();
        requireHost();
        if (!win.navigator?.locks) throw lifeMeetError('LOCK_UNAVAILABLE', '当前页面无法取得跨标签页写锁');
        await new Promise((resolve, reject) => {
            win.navigator.locks.request(JOURNAL, { ifAvailable: true }, lock => {
                if (!lock) return reject(lifeMeetError('WRITER_BUSY', '另一标签页持有见面写锁'));
                return new Promise(done => { release = done; resolve(); });
            }).catch(reject);
        });
    }

    function bound() {
        if (!session || session.chatKey && !sameChat(current(), session.chatKey)) throw lifeMeetError('CHAT_CHANGED', '专属聊天已切换');
    }
    function check(id) {
        kernel.guard();
        requireHost();
        if (!session || session.sessionId !== id) throw lifeMeetError('STALE_SESSION', '见面场次已变化');
        if (job || opening) throw lifeMeetError('HOST_BUSY', '当前操作尚未完成');
        if (session.pending || session.leaving) throw lifeMeetError('RECOVERY_REQUIRED', '请先恢复上次中断的轮次');
        bound();
    }
    function finish() {
        clear();
        win.localStorage.removeItem(JOURNAL);
        win.localStorage.removeItem(VIEW);
        segments = [];
        session = null;
        release?.();
        release = null;
        pause();
        bus.emit('lifeMeet:left', {});
    }

    function route({ lifeId, contactId }) {
        const life = store.getSettings().lives?.[lifeId];
        const phoneOnly = !!(life?.phoneOnly || life?.source?.phoneOnly || life?.chat?.phoneOnly);
        const avatar = meetAvatar(life, contactId);
        return !phoneOnly && host.capabilities?.dedicatedMeet !== false && !!avatar && st?.hasCard(avatar)
            ? 'dedicated' : 'local';
    }

    async function enter({ lifeId, contactId, kind = 'novel', place = '', sky = '', weather = '', length = 800 }) {
        kernel.guard();
        if (opening || session) throw lifeMeetError('HOST_BUSY', '已有见面场次');
        opening = true;
        try {
            await lock();
            if (read()) throw lifeMeetError('RECOVERY_REQUIRED', '请先恢复上次见面');
            if (!await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            const life = store.getSettings().lives?.[lifeId];
            const contact = life?.phone.contacts[contactId];
            if (!contact) throw lifeMeetError('CONTACT_MISSING', '找不到这段人生的联系人');
            const phoneOnly = !!life.phoneOnly;
            if (phoneOnly && kind !== 'stage' && !canNovel()) throw lifeMeetError('PHONE_ONLY', '这段人生仅使用手机设定');
            const avatar = meetAvatar(life, contactId);
            const hasCard = route({ lifeId, contactId }) === 'dedicated';
            if (!hasCard && kind !== 'stage' && !canNovel()) throw lifeMeetError('CARD_MISSING', '联系人没有可用角色卡');
            const returnKey = current();
            const draft = st.draft();
            const bindings = clone(life);
            const existing = bindings.dedicatedChats?.[contactId];
            const imported = bindings.importedChats?.[contactId];
            const chatKey = hasCard ? existing ?? { avatar, chatId: 'Live-' + uuid() } : null;
            if (chatKey && Object.entries(bindings.dedicatedChats ?? {}).some(([id, ref]) => id !== contactId && sameChat(ref, chatKey))) {
                throw lifeMeetError('CHAT_CHANGED', '专属聊天已绑定到别的联系人');
            }
            const setup = { kind, place: clean(place), sky: String(sky ?? ''), weather: clean(weather), length: [400, 800, 1500].includes(length) ? length : 800 };
            if (chatKey && (chatKey.avatar !== avatar || sameChat(chatKey, returnKey))) throw lifeMeetError('CHAT_CHANGED', '角色卡与专属聊天绑定不符，或已在专属聊天');
            if (chatKey && existing) await st.verify(chatKey);
            else if (chatKey) await st.create(chatKey, imported?.avatar === avatar && Array.isArray(imported.rows) ? imported.rows : []);
            kernel.guard();
            session = { sessionId: uuid(), lifeId, contactId, chatKey, returnKey, draft, ...setup, at: clock.now(), start: null, ...(phoneOnly && { phoneOnly }) };
            persist();
            pause();
            await scheduler.drain?.();
            await stopPhone(lifeId);
            kernel.guard();
            localRows = [];
            if (chatKey) await st.open(chatKey);
            kernel.guard();
            bound();
            session.start = rows().length;
            persist();
            if (chatKey) st.draft('');
            await store.mutateSettings(settings => {
                const target = settings.lives[lifeId];
                target.meets ??= {};
                target.meets[session.sessionId] = { id: session.sessionId, contactId, ...setup, segments: [] };
                if (!chatKey) return;
                (target.dedicatedChats ??= {})[contactId] = chatKey;
                if (target.importedChats?.[contactId]?.avatar === avatar) delete target.importedChats[contactId];
            });
            return { sessionId: session.sessionId, chatKey, returnKey };
        } catch (error) {
            if (session) {
                try { await restore(); finish(); }
                catch { throw lifeMeetError('RECOVERY_REQUIRED', '请恢复原聊天与草稿'); }
            } else { release?.(); release = null; }
            throw error;
        } finally { opening = false; }
    }

    async function restore() {
        if (!session.chatKey) return;
        await st.restore(session.returnKey);
        st.draft(session.draft);
    }

    async function readMeet({ lifeId, sessionId }) {
        const life = store.getSettings().lives?.[lifeId];
        if (Object.hasOwn(life?.meets ?? {}, sessionId)) {
            const { rows: savedRows, committedTurn, ...record } = life.meets[sessionId];
            return clone(record);
        }
        throw lifeMeetError('MEET_MISSING', '找不到这次见面');
    }

    async function updateMeet({ lifeId, sessionId, place, sky, weather, kind, length }) {
        kernel.guard();
        const patch = {
            ...(place !== undefined && { place: clean(place) }),
            ...(sky !== undefined && { sky: String(sky ?? '') }),
            ...(weather !== undefined && { weather: clean(weather) }),
            ...(kind !== undefined && { kind }),
            ...([400, 800, 1500].includes(length) && { length }),
        };
        await store.mutateSettings(settings => {
            const life = settings.lives?.[lifeId];
            if (!Object.hasOwn(life?.meets ?? {}, sessionId)) throw lifeMeetError('MEET_MISSING', '找不到这次见面');
            if (kind !== undefined && !['stage', 'novel'].includes(kind)) throw lifeMeetError('INVALID_ACTION', '未知写法');
            if (kind === 'novel' && !canNovel() && (life.phoneOnly || life.source?.phoneOnly || life.chat.phoneOnly)) throw lifeMeetError('PHONE_ONLY', '这段人生仅使用手机设定');
            if (kind === 'novel' && !canNovel() && session?.sessionId === sessionId && !session.chatKey) throw lifeMeetError('CARD_MISSING', '联系人没有可用角色卡');
            Object.assign(life.meets[sessionId], patch);
        });
        if (session?.sessionId === sessionId && session.lifeId === lifeId) {
            Object.assign(session, patch);
            persist();
        }
        return readMeet({ lifeId, sessionId });
    }

    function mark(row, pending, role) {
        row.extra ??= {};
        row.extra[MARK] = { id: pending.id, role };
    }

    function tagged(row, pending, role) {
        return row?.extra?.[MARK]?.id === pending.id && row.extra[MARK].role === role;
    }

    function rollbackPlan(p) {
        const all = rows();
        if (p.action === 'add' || p.action === 'left' || p.action === 'right') {
            if (all.length !== p.index + 1 || !tagged(all[p.index], p, 'reply')) return null;
            return () => { all[p.index] = p.before; };
        }
        const tail = all.slice(p.index);
        if (all.length < p.index || tail.length > 2 || tail.some((row, i) => !tagged(row, p, i ? 'reply' : 'user'))) return null;
        return () => all.splice(p.index);
    }

    function assertTurn(p) {
        bound();
        if (session.pending?.id !== p.id) throw lifeMeetError('RECOVERY_REQUIRED', '轮次已变化');
    }

    async function saveTurn(p) {
        if (!session.chatKey) return;
        const all = rows();
        const tail = JSON.stringify(all.slice(p.index));
        const check = () => {
            assertTurn(p);
            if (rows() !== all || all.length < p.index || JSON.stringify(all.slice(p.index)) !== tail) {
                throw lifeMeetError('RECOVERY_REQUIRED', '聊天尾楼已变化');
            }
        };
        for (const delay of SAVE_BACKOFF_MS) {
            check();
            if (delay) await st.delaySave(delay);
            await st.waitForNativeSave(check);
            check();
            try {
                await host.saveChat();
                check();
                return;
            } catch (error) {
                const transient = error.httpStatus === 500 || error.code === 'EPERM' || error.code === 'EBUSY';
                if (!transient || delay === SAVE_BACKOFF_MS.at(-1) || !kernel.isEnabled()) {
                    if (error.code === 'RECOVERY_REQUIRED' || error.code === 'CHAT_CHANGED') throw error;
                    throw lifeMeetError('SAVE_FAILED', '正文保存失败');
                }
            }
        }
    }

    async function syncSavedRows(p) {
        const key = session.chatKey;
        const disk = await st.readSaved(key, () => assertTurn(p));
        assertTurn(p);
        rows().splice(0, rows().length, ...disk);
        await refresh();
        return disk;
    }

    function restorePendingUserMark(p) {
        const row = rows()[p.index];
        if (p.nativeUser && row?.is_user && !row.extra?.[MARK] && JSON.stringify(row) === p.nativeUser) {
            mark(row, p, 'user');
        }
    }

    async function rollback(p) {
        assertTurn(p);
        restorePendingUserMark(p);
        const apply = rollbackPlan(p);
        if (!apply) throw lifeMeetError('RECOVERY_REQUIRED', '尾楼与中断轮次不一致，已保留原档');
        apply();
        const expected = JSON.stringify(rows());
        try { await saveTurn(p); }
        catch (error) {
            let disk;
            try { disk = await syncSavedRows(p); }
            catch { throw lifeMeetError('RECOVERY_REQUIRED', '无法核对磁盘，请恢复中断轮次'); }
            if (JSON.stringify(disk) !== expected) {
                session.restoredText = p.text;
                persist();
                const failure = lifeMeetError('SAVE_FAILED', '回滚保存失败，已按磁盘恢复正文');
                failure.recoveryRequired = true;
                throw failure;
            }
        }
        await refresh();
        delete session.pending;
        session.restoredText = p.text;
        persist();
        return p.text;
    }

    function capsuleOf(row) {
        const fm = parseMeowFM(trimmed(row.mes));
        return trimmed(row.extra?.blueprintLiveMeetCapsule ?? fm?.plot ?? fm?.scene ?? '');
    }

    async function segment(index, source = rows()) {
        const row = source[index];
        const user = source[index - 1];
        const swipeId = row.swipe_id ?? 0;
        const stage = !!row.extra?.[STAGE_KEY];
        return {
            kind: stage ? 'stage' : 'novel', ...(stage && { stage: { user: stageItems(user), reply: stageItems(row) } }),
            floor: index, userIndex: index - 1, userText: user?.extra?.blueprintLiveMeetText ?? user?.mes ?? '',
            display: await st.display(clean(row.mes)), capsule: capsuleOf(row),
            swipeId, swipeCount: row.swipes?.length ?? 1,
        };
    }

    function openingContext() {
        if (!session || !job || rows().some(row => row.is_user && row.extra?.blueprintLiveStoryOpening)) return '';
        const text = store.getSettings().lives[session.lifeId]?.phone.contacts[session.contactId]?.storyOpening?.text ?? '';
        if (text) job.storyOpening = true;
        return fillNames(text, { charName: store.getSettings().lives[session.lifeId].phone.contacts[session.contactId].name, userName: me(session.lifeId).name });
    }

    /** 长文由酒馆写：组提示词那一会儿换上这段人生的我，返回换回去的函数。 */
    async function wearIdentity() {
        const { user, contacts } = store.getSettings().lives[session.lifeId].phone;
        const { own, name, tavernPersona } = me(session.lifeId);
        const persona = user?.personaEnabled === false ? (own ? '' : tavernPersona) : personaOf(user, contacts[session.contactId], tavernPersona);
        return await st.wear?.({ name, persona }) ?? (() => {});
    }

    function supplements() {
        const life = store.getSettings().lives[session.lifeId];
        const thread = life.phone.threads[session.contactId];
        const contact = life.phone.contacts[session.contactId];
        const view = composeState({ phone: life.phone, chat: life.chat });
        const { agreements } = selectVisibleContext(view, { kind: 'dm', contactId: session.contactId });
        const summaries = (thread?.softSummaries ?? []).filter(summary => (summary.at ?? summary.createdAt ?? 0) >= (thread?.lifeMeetLastAt ?? 0));
        const content = [
            session.place,
            // 专属聊天的第一楼已经是角色卡开场白，不再重复给。
            session.chatKey && life.source?.type === 'card' ? '' : openingContext(),
            // 送出门还没回来：见面就是在那边碰上的。
            view.away?.[session.contactId] && `${contact.name}此刻：${view.contacts[session.contactId].doing}`,
            thread?.relationNow?.text && '现在的关系：' + thread.relationNow.text,
            ...agreements.filter(a => a.state === 'active' && a.withContactId === session.contactId).slice(-6).map(a => a.text),
            ...summaries.slice(-3).map(summary => summary.diaryText),
            resolveContactProfile(contact).history,
        ].filter(v => typeof v === 'string' && v.trim()).map(trimmed).join('\n');
        return content ? trimmed(renderTemplate(resolvePrompt('life_meet_supplement', store.getSettings()).text, { content })) : '';
    }

    async function run(p, execute, { generate = false } = {}) {
        session.pending = p;
        delete session.restoredText;
        persist();
        const active = { stopped: false, phase: generate ? 'generating' : 'saving' };
        job = active;
        let releaseControls;
        const check = () => assertTurn(p);
        active.done = (async () => {
            try {
                releaseControls = st.guardControls?.(() => job === active);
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
                row.mes = trimmed(row.mes);
                if (row.swipes) row.swipes = row.swipes.map(trimmed);
                check();
                const result = await segment(index);
                await saveTurn(p);
                segments = [...segments.filter(s => s.floor !== index), result];
                const saved = await collect(true);
                await store.mutateSettings(settings => {
                    const record = settings.lives[session.lifeId]?.meets?.[session.sessionId];
                    if (!record) return;
                    record.segments = saved;
                    if (!session.chatKey) Object.assign(record, { rows: clone(rows()), committedTurn: p.id });
                });
                delete session.pending;
                persist();
                emit('committed', { turnId: p.id, segment: result });
                return result;
            } catch (error) {
                const code = active.stopped ? 'STOPPED' : error.code ?? 'UPSTREAM_ERROR';
                let failure = lifeMeetError(code, error.message);
                try { await rollback(p); }
                catch (rollbackError) {
                    failure = rollbackError;
                    failure.recoveryRequired = true;
                }
                failure.text = p.text;
                emit(failure.code === 'STOPPED' ? 'stopped' : 'failed', {
                    turnId: p.id, code: failure.code, text: p.text, recoveryRequired: !!failure.recoveryRequired,
                });
                throw failure;
            } finally {
                clear();
                releaseControls?.();
                job = null;
            }
        })();
        return active.done;
    }

    async function send({ sessionId, text }) {
        check(sessionId);
        if (session.phoneOnly && !canNovel()) throw lifeMeetError('PHONE_ONLY', '这段人生仅使用手机设定，请用对戏');
        if (!session.chatKey && canNovel()) {
            localNovel.requireRoute();
            return appendPair({ sessionId, text, produce: (signal, index, onText) =>
                localNovel.produce({ text, index, signal, onText }) });
        }
        if (!session.chatKey) throw lifeMeetError('CARD_MISSING', '联系人没有可用角色卡');
        if (!trimmed(text)) throw lifeMeetError('EMPTY_TEXT', '请输入可发送的正文');
        const p = { id: uuid(), index: rows().length, text: String(text) };
        return run(p, async assertTurn => {
            if (session.chatKey && !await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            assertTurn();
            const stopSent = host.on(host.eventTypes.MESSAGE_SENT, index => {
                const row = rows()[index];
                if (sameChat(current(), session.chatKey) && session.pending?.id === p.id && index === p.index && row?.is_user) {
                    p.nativeUser = JSON.stringify(row);
                    persist();
                    mark(row, p, 'user');
                }
            });
            try { await st.send(trimmed(text), me(session.lifeId).name); } finally { stopSent(); }
            assertTurn();
            if (rows().length !== p.index + 1 || !tagged(rows()[p.index], p, 'user')) throw lifeMeetError('RECOVERY_REQUIRED', '用户楼未能绑定轮次');
            rows()[p.index].extra.blueprintLiveMeetText = p.text;
            await saveTurn(p);
            assertTurn();
            if (job.stopped) throw lifeMeetError('STOPPED', '已停止');
            const result = await generate(p, p.index + 1, () => st.generate());
            if (!result || job.upstreamStopped) throw lifeMeetError('UPSTREAM_ERROR', '上游未完成生成');
            return p.index + 1;
        }, { generate: true });
    }

    async function generate(p, index, execute) {
        const key = session.chatKey;
        const same = () => !!job && sameChat(current(), key) && session?.pending?.id === p.id;
        const tag = () => {
            const row = rows()[index];
            if (same() && rows().length === index + 1 && row && !row.is_user && !row.is_system) mark(row, p, 'reply');
        };
        const listeners = [
            host.on(host.eventTypes.STREAM_TOKEN_RECEIVED, text => {
                tag();
                if (same()) emit('text', { text: clean(text) });
            }),
            host.on(host.eventTypes.MESSAGE_RECEIVED, floor => { if (floor === index) tag(); }),
            host.on(host.eventTypes.GENERATION_STOPPED, () => { if (same()) job.upstreamStopped = true; }),
        ];
        try {
            rows().forEach(scrubStage);
            st.prompt(PROMPT, supplements(), () => kernel.isEnabled() && same());
            const takeOff = await wearIdentity();
            try {
                const result = await execute();
                tag();
                return result;
            } finally { takeOff(); }
        } finally {
            clear();
            listeners.forEach(unsubscribe => unsubscribe());
        }
    }

    /** 对戏的一次副 API 请求：停止与关总开关走这里的信号，不碰酒馆生成。 */
    async function ask(p, produce, assertTurn) {
        const controller = new AbortController();
        const active = job;
        active.abort = () => controller.abort();
        const made = await produce(controller.signal, p.index, text => {
            if (job === active && !active.stopped) emit('text', { text: clean(text).replace(/^\s*<live>/i, '') });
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
        check(sessionId);
        const index = rows().length - 1;
        const row = rows()[index];
        if (index < session.start || row?.extra?.[MARK]?.role !== 'reply') throw lifeMeetError('STALE_REPLY', '没有可切换的正文');
        const count = row.swipes?.length ?? 1;
        const selected = row.swipe_id ?? 0;
        if (action === 'left' && selected === 0 || action === 'right' && selected + 1 >= count) throw lifeMeetError('SWIPE_BOUNDARY', '没有更多候选');
        if (!['left', 'right', 'add'].includes(action)) throw lifeMeetError('INVALID_ACTION', '未知候选操作');
        if (action === 'add' && readStage(row) && !produce) throw lifeMeetError('INVALID_ACTION', '对戏段请用 changeStage 换一版');
        if (action === 'add' && !produce && !session.chatKey && canNovel()) {
            localNovel.requireRoute();
            produce = (signal, _, onText) => localNovel.produce({
                text: rows()[index - 1]?.mes, index: index - 1, signal, onText,
            });
        }
        const p = { id: uuid(), index, action, before: clone(row) };
        return run(p, async assertTurn => {
            if (session.chatKey && !await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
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
                if (job.upstreamStopped || rows()[index]?.swipes?.length !== count + 1 || !rows()[index]?.mes?.trim()) throw lifeMeetError('UPSTREAM_ERROR', '新候选未完成');
            } else {
                if (!session.chatKey) {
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
        if (session?.sessionId !== sessionId || job?.phase !== 'generating') throw lifeMeetError('NO_GENERATION', '没有可停止的生成');
        const active = job;
        active.stopped = true;
        bound();
        if (active.abort) active.abort();
        else if (session.chatKey) await st.stop();
        try { await active.done; } catch (error) {
            if (error.code !== 'STOPPED') throw error;
            return { stopped: true, rollback: true, text: error.text };
        }
        return { stopped: false };
    }

    async function segmentWithCandidates(index, source = rows()) {
        const row = source[index];
        const result = await segment(index, source);
        const candidates = await Promise.all((row.swipes ?? [row.mes]).map(async (mes, swipeId) => {
            const extra = swipeId === result.swipeId ? row.extra : row.swipe_info?.[swipeId]?.extra;
            const candidate = { mes, extra };
            return { swipeId, display: await st.display(clean(mes)), capsule: capsuleOf(candidate),
                ...(extra?.[STAGE_KEY] && { stage: { user: stageItems(source[index - 1]), reply: stageItems(candidate) } }) };
        }));
        return { ...result, candidates };
    }

    async function collect(includeCandidates = false) {
        return Promise.all(rows().flatMap((row, index) =>
            index >= session.start && row.extra?.[MARK]?.role === 'reply'
                ? [includeCandidates ? segmentWithCandidates(index) : segment(index)] : []));
    }

    async function leave({ sessionId }) {
        check(sessionId);
        opening = true;
        try {
            if (!await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            clear();
            const segments = await collect(true);
            bound();
            const summary = segments.map(s => s.capsule).filter(Boolean).join('\n');
            const last = segments.at(-1);
            const spoken = last?.stage?.reply?.flatMap(item => item.beats ?? []).find(beat => beat.kind !== 'think')?.text;
            const excerpt = clean(spoken || last?.display).match(/[^。！？!?\r\n]+[。！？!?]?/)?.[0].trim().slice(0, 100) ?? '';
            const text = summary || excerpt;
            const capsule = text ? { text, ...(!summary && { excerpt: true }), firstFloor: segments[0].userIndex, lastFloor: segments.at(-1).floor,
                candidates: segments.map(({ floor, swipeId }) => ({ floor, swipeId })) } : null;
            await store.mutateSettings(settings => {
                const life = settings.lives[session.lifeId];
                life.meets ??= {};
                const record = life.meets[sessionId] ??= { id: sessionId, contactId: session.contactId, kind: session.kind ?? 'novel', place: '', sky: '' };
                Object.assign(record, { segments, summary, excerpt: summary ? '' : excerpt });
            });
            if (capsule) {
                const { lifeId, contactId } = session;
                const at = clock.now();
                await store.scoped(lifeId).mutatePhone(phone => {
                    const thread = phone.threads[contactId];
                    if (thread.hotMessages.some(m => m.id === sessionId)) return;
                    thread.hotMessages.push({ id: sessionId, from: contactId, kind: 'text', text, capsule, createdAt: at,
                        visibility: 'private', deliveryState: 'read', origin: 'live' });
                    thread.lifeMeetLastAt = at;
                    if (summary) putNote(thread, { category: '经历', text: text.slice(0, 240) }, 'life-meet', at);
                });
                bus.emit('message:added', { lifeId, threadId: contactId, messageId: sessionId });
            }
            session.leaving = true;
            persist();
            await resumePhone();
            await restore();
            finish();
            return { restored: true, capsule };
        } finally { opening = false; }
    }

    async function resumePhone() {
        const at = clock.now();
        await store.scoped(session.lifeId).mutatePhone(phone => {
            for (const planned of phone.plannedMessages ?? []) {
                if (planned.scheduledAt <= at && ['pending', 'needs_rewrite'].includes(planned.status)) planned.status = 'voided';
            }
            if (phone.realtime) {
                phone.realtime.lastSeenAt = at;
                phone.realtime.lastTickAt = at;
            }
        });
    }

    async function recover({ action = 'rollback' } = {}) {
        kernel.guard();
        requireHost();
        if (opening || job) throw lifeMeetError('HOST_BUSY', '操作进行中');
        opening = true;
        try {
            if (!session) {
                await lock();
                session = read();
                if (!session) { release(); release = null; return null; }
            }
            if (!await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            if (action === 'return' || session.leaving) {
                const text = session.pending?.text ?? session.restoredText;
                await restore();
                await resumePhone();
                finish();
                return { restored: true, text };
            }
            if (action !== 'rollback') throw lifeMeetError('INVALID_ACTION', '未知恢复操作');
            if (!session.chatKey) {
                const record = store.getSettings().lives?.[session.lifeId]?.meets?.[session.sessionId];
                if (!record) { finish(); return { restored: true }; }
                localRows = clone(record.rows ?? []);
                const pending = session.pending;
                if (pending && record.committedTurn !== pending.id) session.restoredText = pending.text;
                delete session.pending;
                session.start = 0;
                ({ place: session.place, kind: session.kind, sky: session.sky, length: session.length } = record);
                persist();
                pause();
                segments = await collect();
                emit('recovered');
                return status();
            }
            const life = store.getSettings().lives?.[session.lifeId];
            const binding = life?.dedicatedChats?.[session.contactId];
            if (!sameChat(binding, session.chatKey) || meetAvatar(life, session.contactId) !== session.chatKey.avatar) {
                throw lifeMeetError('CHAT_CHANGED', '专属聊天绑定已变化，请回到原聊天');
            }
            await st.verify(session.chatKey);
            await st.open(session.chatKey);
            bound();
            let text = session.restoredText;
            if (session.pending) {
                try {
                    const pending = session.pending;
                    // 重新载入后，以持久化尾楼为准；角色已选中时，宿主仍可能在初始化内存楼层。
                    await syncSavedRows(pending);
                    text = await rollback(pending);
                }
                catch (error) { error.text = session.pending.text; throw error; }
            }
            if (session.start == null) session.start = rows().length;
            persist();
            pause();
            segments = await collect();
            emit('recovered');
            return { ...await status(), text };
        } finally { opening = false; }
    }

    async function status() {
        const s = session ?? read();
        if (!s) return { phase: 'idle', segments: [] };
        const view = JSON.parse(win.localStorage.getItem(VIEW) ?? 'null');
        return { sessionId: s.sessionId, lifeId: s.lifeId, contactId: s.contactId, chatKey: s.chatKey,
            phase: job?.phase ?? (!session || s.pending || s.leaving || s.chatKey && !sameChat(current(), s.chatKey) ? 'recovery' : 'ready'), text: s.restoredText,
            place: s.place, sky: s.sky, kind: s.kind,
            segments: session && (!s.chatKey || sameChat(current(), s.chatKey)) ? await collect() : view?.sessionId === s.sessionId ? view.segments : [] };
    }

    async function appendPair({ sessionId, text, reply, capsule, user: mine, produce }) {
        check(sessionId);
        if (!trimmed(text) || !produce && !trimmed(reply)) throw lifeMeetError('EMPTY_TEXT', '对戏需要两段正文');
        const p = { id: uuid(), index: rows().length, text: String(text) };
        return run(p, async assertTurn => {
            if (session.chatKey && !await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            assertTurn();
            const made = produce ? await ask(p, produce, assertTurn) : { mes: trimmed(reply), extra: { blueprintLiveMeetCapsule: trimmed(capsule) } };
            if (rows().length !== p.index) throw lifeMeetError('STALE_REPLY', '正文尾楼已变化');
            const send_date = new Date(clock.now()).toISOString();
            const user = { name: mine?.name ?? '你', is_user: true, is_system: false, send_date, mes: mine?.mes ?? trimmed(text),
                extra: { ...mine?.extra, blueprintLiveMeetText: p.text } };
            const ai = { name: session.chatKey ? current().charName : store.getSettings().lives[session.lifeId].phone.contacts[session.contactId].name, is_user: false, is_system: false, send_date, mes: made.mes,
                swipes: [made.mes], swipe_id: 0, extra: made.extra };
            mark(user, p, 'user');
            mark(ai, p, 'reply');
            ai.swipe_info = [{ send_date, extra: clone(ai.extra) }];
            rows().push(user, ai);
            await refresh();
            return p.index + 1;
        }, { generate: !!produce });
    }

    return {
        setLocalNovel(value) { localNovel = value; },
        api: { route, enter, send, change, stop, leave, recover, status, readMeet, updateMeet },
        appendPair, capsuleOf, openingContext, rows, current: () => session,
        replyFloors: () => rows().flatMap((row, index) => row.extra?.[MARK]?.role === 'reply' ? [index] : []),
        paused, frozen, hasSession: () => !!(session ?? read()), ownsChat: () => sameChat(current(), (session ?? read())?.chatKey),
        module: {
            id: 'life-meet',
            activate() {
                if (!st) return;
                void st.takeOffLeftover?.();
                const sync = event => {
                    if (event.key !== VIEW || !event.newValue || session) return;
                    const { event: name, payload } = JSON.parse(event.newValue);
                    bus.emit('lifeMeet:' + name, payload);
                };
                win.addEventListener('storage', sync);
                off = [host.on(host.eventTypes.CHAT_CHANGED, clear), () => win.removeEventListener('storage', sync)];
            },
            async deactivate() {
                clear();
                off.splice(0).forEach(unsubscribe => unsubscribe());
                if (job?.phase === 'generating') {
                    job.stopped = true;
                    if (job.abort) job.abort();
                    else if (sameChat(current(), session.chatKey)) await st.stop();
                }
                await job?.done.catch(() => {});
                if (session) { session = null; release?.(); release = null; }
            },
            cleanupWhenDisabled: clear,
        },
    };
}
