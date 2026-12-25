import { meetAvatar } from '../../storage/life-chats.js';
import { PROMPT, JOURNAL, VIEW, lifeMeetError, sameChat, clone, clean } from './meet-shared.js';

export function createMeetSession({ host, st, win, kernel, store, bus, clock, scheduler, stopPhone, uuid, state }) {
    // 独立版没有酒馆聊天，场次用自己的楼层，沿用轮次解析与候选逻辑。
    const canNovel = () => !!(state.localNovel && host.capabilities?.localNovel);
    const rows = () => state.session?.chatKey === null ? state.localRows : host.getChat();
    const refresh = () => state.session.chatKey ? st.refresh() : undefined;
    const current = () => host.getHomeChatRef?.();
    function read() {
        try { return JSON.parse((st ? win?.localStorage?.getItem(JOURNAL) : null) ?? 'null'); }
        catch { return null; }
    }
    const persist = () => win.localStorage.setItem(JOURNAL, JSON.stringify(state.session));
    const clear = () => st?.prompt(PROMPT, '');
    const emit = (name, data = {}) => {
        const payload = { sessionId: state.session?.sessionId, turnId: state.session?.pending?.id, ...data };
        if (state.session) {
            win.localStorage.setItem(VIEW, JSON.stringify({
                sessionId: state.session.sessionId, segments: state.segments, event: name, payload,
            }));
        }
        bus.emit('lifeMeet:' + name, payload);
    };
    const pause = () => scheduler.syncHeartbeat();
    const paused = id => id != null && (state.session ?? read())?.lifeId === id;
    const frozen = id => paused(id) ? (state.session ?? read()).at : clock.now();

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
                return new Promise(done => { state.release = done; resolve(); });
            }).catch(reject);
        });
    }

    function bound() {
        if (!state.session || state.session.chatKey && !sameChat(current(), state.session.chatKey)) throw lifeMeetError('CHAT_CHANGED', '专属聊天已切换');
    }
    function check(id) {
        kernel.guard();
        requireHost();
        if (!state.session || state.session.sessionId !== id) throw lifeMeetError('STALE_SESSION', '见面场次已变化');
        if (state.job || state.opening) throw lifeMeetError('HOST_BUSY', '当前操作尚未完成');
        if (state.session.pending || state.session.leaving) throw lifeMeetError('RECOVERY_REQUIRED', '请先恢复上次中断的轮次');
        bound();
    }
    function finish() {
        clear();
        win.localStorage.removeItem(JOURNAL);
        win.localStorage.removeItem(VIEW);
        state.segments = [];
        state.session = null;
        state.release?.();
        state.release = null;
        pause();
        bus.emit('lifeMeet:left', {});
    }

    /** 在酒馆里：长文和对戏都写进专属聊天；独立版：写在手机自己的存档里。 */
    const route = () => st && host.capabilities?.dedicatedMeet !== false ? 'dedicated' : 'local';

    async function enter({ lifeId, contactId, kind = 'novel', place = '', sky = '', weather = '', length = 800 }) {
        kernel.guard();
        if (state.opening || state.session) throw lifeMeetError('HOST_BUSY', '已有见面场次');
        state.opening = true;
        try {
            await lock();
            if (read()) throw lifeMeetError('RECOVERY_REQUIRED', '请先恢复上次见面');
            if (!await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            if (!store.getSettings().lives?.[lifeId]?.phone.contacts[contactId]) throw lifeMeetError('CONTACT_MISSING', '找不到这段人生的联系人');
            const dedicated = route() === 'dedicated';
            if (dedicated) await state.ensureCard?.({ lifeId, contactId });
            kernel.guard();
            const life = store.getSettings().lives[lifeId];
            const avatar = meetAvatar(life, contactId);
            if (dedicated && !(avatar && st.hasCard(avatar))) throw lifeMeetError('CARD_MISSING', '联系人没有可用角色卡');
            const returnKey = current();
            const draft = st.draft();
            const bindings = clone(life);
            // 原来那张卡在酒馆里删掉了，聊天也就没了：换新卡，另开一份。
            const usable = ref => ref && (ref.avatar === avatar || st.hasCard(ref.avatar)) ? ref : null;
            const existing = usable(bindings.dedicatedChats?.[contactId]);
            const imported = bindings.importedChats?.[contactId];
            const carry = !!imported && (imported.avatar === avatar || !st.hasCard?.(imported.avatar));
            const chatKey = dedicated ? existing ?? { avatar, chatId: 'Live-' + uuid() } : null;
            if (chatKey && Object.entries(bindings.dedicatedChats ?? {}).some(([id, ref]) => id !== contactId && sameChat(ref, chatKey))) {
                throw lifeMeetError('CHAT_CHANGED', '专属聊天已绑定到别的联系人');
            }
            const setup = { kind, place: clean(place), sky: String(sky ?? ''), weather: clean(weather), length: [400, 800, 1500].includes(length) ? length : 800 };
            if (chatKey && (chatKey.avatar !== avatar || sameChat(chatKey, returnKey))) throw lifeMeetError('CHAT_CHANGED', '角色卡与专属聊天绑定不符，或已在专属聊天');
            if (chatKey && existing) await st.verify(chatKey);
            else if (chatKey) await st.create(chatKey, carry && Array.isArray(imported.rows) ? imported.rows : []);
            kernel.guard();
            state.session = { sessionId: uuid(), lifeId, contactId, chatKey, returnKey, draft, ...setup, at: clock.now(), start: null };
            persist();
            pause();
            await scheduler.drain?.();
            await stopPhone(lifeId);
            kernel.guard();
            state.localRows = [];
            if (chatKey) await st.open(chatKey);
            kernel.guard();
            bound();
            state.session.start = rows().length;
            persist();
            if (chatKey) st.draft('');
            await store.mutateSettings(settings => {
                const target = settings.lives[lifeId];
                target.meets ??= {};
                target.meets[state.session.sessionId] = { id: state.session.sessionId, contactId, ...setup, segments: [] };
                if (!chatKey) return;
                (target.dedicatedChats ??= {})[contactId] = chatKey;
                if (carry) delete target.importedChats[contactId];
            });
            return { sessionId: state.session.sessionId, chatKey, returnKey };
        } catch (error) {
            if (state.session) {
                try { await restore(); finish(); }
                catch { throw lifeMeetError('RECOVERY_REQUIRED', '请恢复原聊天与草稿'); }
            } else { state.release?.(); state.release = null; }
            throw error;
        } finally { state.opening = false; }
    }

    async function restore() {
        if (!state.session.chatKey) return;
        await st.restore(state.session.returnKey);
        st.draft(state.session.draft);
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
            Object.assign(life.meets[sessionId], patch);
        });
        if (state.session?.sessionId === sessionId && state.session.lifeId === lifeId) {
            Object.assign(state.session, patch);
            persist();
        }
        return readMeet({ lifeId, sessionId });
    }
    return { canNovel, rows, refresh, current, read, persist, clear, emit, pause, paused, frozen, requireHost, lock, bound, check, finish, restore, route, enter, readMeet, updateMeet };
}
