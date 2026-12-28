import { isCardHolder } from '../../memory/card-kind.js';
import { acquireMeetLease } from './lease.js';
import { meetAvatar, meetLife } from '../../storage/life-chats.js';
import { PROMPT, JOURNAL, VIEW, lifeMeetError, sameChat, chatExists, forgetMissingChat, clone, clean } from './meet-shared.js';

const cleanIntent = value => Array.from(clean(value)).slice(0, 300).join('').trim();

function newChatKey(avatar, name, uuid) {
    const safeName = String(name ?? '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim();
    const label = Array.from(safeName).slice(0, 24).join('') || '联系人';
    return { avatar, chatId: `Live-${label}-线下模式-${uuid().replace(/-/g, '').slice(-16)}` };
}

export function createMeetSession({ host, st, win, kernel, store, bus, clock, scheduler, stopPhone, uuid, state }) {
    // 独立版没有酒馆聊天，场次用自己的楼层，沿用轮次解析与候选逻辑。
    const canNovel = () => !!(state.localNovel && host.capabilities?.localNovel);
    const rows = () => state.session?.chatKey === null ? state.localRows : host.getChat();
    const refresh = () => state.session.chatKey ? st.refresh() : undefined;
    const current = () => host.getHomeChatRef?.();
    const scope = async options => {
        try {
            return await st?.scope?.(options) ?? 'local';
        } catch {
            throw lifeMeetError('OWNER_UNKNOWN', '暂时认不出当前酒馆账号，连接恢复后可以继续');
        }
    };
    const key = (base, owner = state.owner) => owner == null ? null : base + ':v2:' + owner;
    async function readFresh(base = JOURNAL) {
        try {
            const owner = await scope();
            const journal = load(JOURNAL, owner);
            if (state.ownerPending || state.confirmedOwner !== owner) publishObservation(owner, journal);
            if (!belongs(journal)) return null;
            return base === JOURNAL ? journal : load(base, owner);
        } catch { return null; }
    }
    function belongs(record) {
        return !!record && Object.hasOwn(meetLife(store.getSettings(), record.lifeId)?.phone?.contacts ?? {}, record.contactId);
    }
    const load = (base, owner) => JSON.parse(win.localStorage.getItem(key(base, owner)) ?? 'null');
    let revision = 0;
    function publishObservation(owner, record) {
        state.confirmedOwner = owner;
        state.ownerPending = false;
        state.interrupted = belongs(record) ? record : null;
        state.interruptedOwner = owner;
        pause();
        bus.emit('context:changed', {});
    }
    async function observe(fresh = false) {
        const requested = ++revision;
        try {
            const owner = await scope({ fresh });
            const record = load(JOURNAL, owner);
            if (requested === revision) publishObservation(owner, record);
        } catch {
            if (requested === revision && !state.session) {
                state.interrupted = null;
                state.ownerPending = !!st?.scope;
                pause();
            }
        }
    }
    const observed = () => state.session && state.owner === state.confirmedOwner ? state.session
        : state.interruptedOwner === state.confirmedOwner && belongs(state.interrupted) ? state.interrupted : null;
    async function verifyOwner(fresh = false) {
        state.assertLease?.();
        const owner = await scope({ fresh });
        state.confirmedOwner = owner;
        if (state.owner !== owner) throw lifeMeetError('SAVE_OWNER', '酒馆账号已切换，请切回原账号继续');
        if (state.session && !belongs(state.session)) throw lifeMeetError('CONTACT_MISSING', '这段人生或联系人已不在当前存档');
        state.assertLease?.();
    }
    function read() {
        try { const record = load(JOURNAL, state.owner); return belongs(record) ? record : null; }
        catch { return null; }
    }
    function persist() {
        state.assertLease?.();
        win.localStorage.setItem(key(JOURNAL), JSON.stringify(state.session));
    }
    const clear = () => st?.prompt(PROMPT, '');
    const emit = (name, data = {}) => {
        const payload = { sessionId: state.session?.sessionId, turnId: state.session?.pending?.id, ...data };
        if (state.session) {
            state.assertLease?.();
            win.localStorage.setItem(key(VIEW), JSON.stringify({
                sessionId: state.session.sessionId, segments: state.segments, event: name, payload,
            }));
        }
        bus.emit('lifeMeet:' + name, payload);
    };
    const notify = (name, data) => bus.emit('lifeMeet:' + name, {
        sessionId: state.session?.sessionId, turnId: state.session?.pending?.id, ...data,
    });
    const pause = () => scheduler.syncHeartbeat();
    const paused = id => id != null && (state.ownerPending || observed()?.lifeId === id);
    const frozen = id => observed()?.lifeId === id && id != null ? observed().at : clock.now();

    function requireHost() {
        const fullscreen = win?.location?.hash?.slice(1).split('&').includes('bp-live=1');
        if (!st || host.capabilities?.dedicatedMeet !== false && (fullscreen || win.documentPictureInPicture?.window)) {
            throw lifeMeetError('HOST_ONLY', '请在酒馆宿主页操作');
        }
    }

    async function lock() {
        kernel.guard();
        requireHost();
        state.owner = state.confirmedOwner = await scope({ fresh: true });
        state.ownerPending = false;
        if (!win.navigator?.locks) {
            const lease = await acquireMeetLease(win, key(JOURNAL) + ':lease');
            state.assertLease = lease.assert;
            state.release = () => { state.assertLease = null; lease.release(); };
            return;
        }
        await new Promise((resolve, reject) => {
            win.navigator.locks.request(key(JOURNAL), { ifAvailable: true }, lock => {
                if (!lock) return reject(lifeMeetError('WRITER_BUSY', '另一标签页正在用线下模式'));
                return new Promise(done => { state.release = done; resolve(); });
            }).catch(reject);
        });
    }

    function bound() {
        state.assertLease?.();
        if (!state.session || state.session.chatKey && !sameChat(current(), state.session.chatKey)) throw lifeMeetError('CHAT_CHANGED', '专属聊天已切换');
    }
    function checkSession(id) {
        kernel.guard();
        requireHost();
        if (!state.session || state.session.sessionId !== id) throw lifeMeetError('STALE_SESSION', '线下模式的场次已变化');
        if (state.job || state.opening) throw lifeMeetError('HOST_BUSY', '当前操作尚未完成');
    }
    function checkReadySession() {
        if (state.session.pending || state.session.leaving) throw lifeMeetError('RECOVERY_REQUIRED', '请先恢复上次中断的轮次');
        bound();
    }
    function check(id) {
        checkSession(id);
        checkReadySession();
    }
    function finish() {
        state.assertLease?.();
        clear();
        win.localStorage.removeItem(key(JOURNAL));
        win.localStorage.removeItem(key(VIEW));
        state.segments = [];
        state.session = null;
        state.retryCommit = null;
        state.interrupted = null;
        state.release?.();
        state.release = null;
        pause();
        bus.emit('lifeMeet:left', {});
    }

    /** 在酒馆里：长文和对戏都写进专属聊天；独立版：写在手机自己的存档里。 */
    const route = () => st && host.capabilities?.dedicatedMeet !== false ? 'dedicated' : 'local';

    async function enter({ lifeId, contactId, kind = 'novel', cardChoice, place = '', intent = '', sky = '', weather = '', length = 800, visit = false, validateVisit }) {
        kernel.guard();
        if (state.opening || state.session) throw lifeMeetError('HOST_BUSY', '线下模式已在进行');
        state.opening = true;
        try {
            await lock();
            await verifyOwner();
            if (read()) throw lifeMeetError('RECOVERY_REQUIRED', '请先恢复上次的线下模式');
            if (!await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            const startingLife = meetLife(store.getSettings(), lifeId), contact = startingLife?.phone.contacts[contactId];
            if (!contact || isCardHolder(contact, startingLife.chat?.appData)) throw lifeMeetError('CONTACT_MISSING', '找不到这段人生的联系人');
            if (lifeId === 'brain' && (store.getLifeId() !== 'brain' || contactId !== 'brain')) throw lifeMeetError('CONTACT_MISSING', '请先打开主脑聊天');
            const dedicated = route() === 'dedicated';
            await verifyOwner();
            const chosen = contact.cardOriginName ? (['original', 'phone'].includes(cardChoice) ? cardChoice : contact.meetCardChoice ?? 'original') : null;
            const ensured = dedicated && await state.ensureCard?.({ lifeId, contactId, cardChoice: chosen });
            kernel.guard();
            const life = meetLife(store.getSettings(), lifeId);
            const avatar = ensured || meetAvatar(life, contactId);
            const effective = chosen === 'original' && avatar !== contact.cardAvatar ? 'phone' : chosen;
            if (dedicated && !(avatar && st.hasCard(avatar))) throw lifeMeetError('CARD_MISSING', '联系人没有可用角色卡');
            // 载入途中拿不到原聊天，记成空会让散场时把聊天关掉。
            if (host.chatLoading?.()) throw lifeMeetError('HOST_BUSY', '酒馆正在载入聊天');
            const returnKey = current();
            const draft = st.draft();
            const bindings = clone(life);
            // 原来那张卡在酒馆里删掉了，聊天也就没了：换新卡，另开一份。
            const usable = ref => ref?.avatar === avatar && (lifeId !== 'brain' || ref.chatId?.startsWith('Live-')) ? ref : null;
            const alternate = bindings.alternateMeetChats?.[contactId]?.[avatar];
            const existing = usable(bindings.dedicatedChats?.[contactId]) ?? (alternate?.lifeId === lifeId ? usable(alternate.ref) : null);
            const imported = bindings.importedChats?.[contactId];
            const carry = !!imported && (imported.avatar === avatar || !st.hasCard?.(imported.avatar));
            if (dedicated && existing && Object.entries(bindings.dedicatedChats ?? {}).some(([id, ref]) => id !== contactId && sameChat(ref, existing))) {
                throw lifeMeetError('CHAT_CHANGED', '专属聊天已绑定到别的联系人');
            }
            await verifyOwner(true);
            const missing = dedicated && existing && !await chatExists(st, existing) ? existing : null;
            const chatKey = dedicated ? (!missing && existing) || newChatKey(avatar, contact.name, uuid) : null;
            const setup = { ...(visit && { visit: ['encounter', 'bond'].includes(visit) ? visit : true }), kind, place: clean(place), intent: cleanIntent(intent), sky: String(sky ?? ''), weather: clean(weather), length: [400, 800, 1500].includes(length) ? length : 800 };
            if (chatKey && chatKey.avatar !== avatar) throw lifeMeetError('CHAT_CHANGED', '角色卡与专属聊天绑定不符');
            await verifyOwner(true);
            if (chatKey && (!existing || missing)) {
                await st.create(chatKey, carry && Array.isArray(imported.rows) ? imported.rows : [], () => verifyOwner(true));
            }
            kernel.guard();
            await verifyOwner();
            if (visit && validateVisit && !validateVisit()) throw lifeMeetError('HOST_BUSY', '来访已取消');
            state.session = { sessionId: uuid(), lifeId, contactId, chatKey, returnKey, draft, ...setup, at: clock.now(), start: null };
            persist();
            pause();
            await scheduler.drain?.();
            await stopPhone(lifeId);
            kernel.guard();
            state.localRows = [];
            await verifyOwner();
            if (chatKey && !sameChat(current(), chatKey)) await st.open(chatKey, () => verifyOwner(true));
            kernel.guard();
            await verifyOwner(true);
            bound();
            state.session.start = rows().length;
            persist();
            if (chatKey) st.draft('');
            await store.mutateSettings(settings => {
                const target = meetLife(settings, lifeId);
                const old = target.dedicatedChats?.[contactId];
                const previous = bindings.dedicatedChats?.[contactId];
                if (chatKey && (old || previous) && !sameChat(old, previous)) {
                    throw lifeMeetError('CHAT_CHANGED', '专属聊天绑定已变化');
                }
                target.meets ??= {};
                target.meets[state.session.sessionId] = { id: state.session.sessionId, contactId, chatKey, at: state.session.at, taggedRows: true, ...setup, segments: [] };
                if (!chatKey) return;
                if (missing) forgetMissingChat(target, lifeId, contactId, missing);
                if (old && old.avatar !== avatar) {
                    const byContact = (target.alternateMeetChats ??= {});
                    (byContact[contactId] ??= {})[old.avatar] = { lifeId, ref: old };
                }
                (target.dedicatedChats ??= {})[contactId] = chatKey;
                if (effective) target.phone.contacts[contactId].meetCardChoice = effective;
                if (carry) delete target.importedChats[contactId];
            });
            emit('entered');
            return { sessionId: state.session.sessionId, chatKey, returnKey, place: setup.place, intent: setup.intent };
        } catch (error) {
            if (state.session) {
                try { await restore(); finish(); }
                catch { throw lifeMeetError('RECOVERY_REQUIRED', '请恢复原聊天与草稿'); }
            } else { state.release?.(); state.release = null; }
            throw error;
        } finally { state.opening = false; }
    }

    async function restore() {
        await verifyOwner(true);
        if (!state.session.chatKey) return;
        await st.restore(state.session.returnKey, () => verifyOwner(true));
        await verifyOwner(true);
        st.draft(state.session.draft);
    }

    async function readMeet({ lifeId, sessionId }) {
        const life = meetLife(store.getSettings(), lifeId);
        if (Object.hasOwn(life?.meets ?? {}, sessionId)) {
            const { rows: savedRows, committedTurn, ...record } = life.meets[sessionId];
            return clone(record);
        }
        throw lifeMeetError('MEET_MISSING', '找不到这一段');
    }

    async function updateMeet({ lifeId, sessionId, place, intent, sky, weather, kind, length }) {
        kernel.guard();
        const patch = {
            ...(intent !== undefined && { intent: cleanIntent(intent) }),
            ...(place !== undefined && { place: clean(place) }),
            ...(sky !== undefined && { sky: String(sky ?? '') }),
            ...(weather !== undefined && { weather: clean(weather) }),
            ...(kind !== undefined && { kind }),
            ...([400, 800, 1500].includes(length) && { length }),
        };
        await store.mutateSettings(settings => {
            const life = meetLife(settings, lifeId);
            if (!Object.hasOwn(life?.meets ?? {}, sessionId)) throw lifeMeetError('MEET_MISSING', '找不到这一段');
            if (kind !== undefined && !['stage', 'novel'].includes(kind)) throw lifeMeetError('INVALID_ACTION', '未知写法');
            Object.assign(life.meets[sessionId], patch);
        });
        if (state.session?.sessionId === sessionId && state.session.lifeId === lifeId) {
            await verifyOwner();
            Object.assign(state.session, patch);
            persist();
        }
        return readMeet({ lifeId, sessionId });
    }
    return { readFresh, verifyOwner, observe, observed, notify, canNovel, rows, refresh, current, read, persist, clear, emit, pause, paused, frozen, requireHost, lock, bound, checkSession, checkReadySession, check, finish, restore, route, enter, readMeet, updateMeet };
}
