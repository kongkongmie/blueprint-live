import { findMeetChat, meetLife } from '../storage/life-chats.js';
import { shownName } from './names.js';
import { newId } from './uuid.js';
import { JOURNAL, MARK, VIEW, sameChat } from './life-meet/meet-shared.js';
import { createMeetSession } from './life-meet/session.js';
import { createTurnView } from './life-meet/turn-view.js';
import { createTurnJournal } from './life-meet/turn-journal.js';
import { createTavernGeneration } from './life-meet/tavern-generation.js';
import { createMeetTurns } from './life-meet/turns.js';
import { createMeetRemoval } from './life-meet/removal.js';
import { createMeetCloseout } from './life-meet/closeout.js';

export { lifeMeetError, sameChat, clean as cleanMeetText } from './life-meet/meet-shared.js';

export function createLifeMeet({ me, host, kernel, store, bus, clock, scheduler, bond, stopPhone = async () => {} }) {
    const st = host.lifeMeet;
    const win = host.window;
    const uuid = () => newId();
    const state = { session: undefined, job: undefined, opening: false, release: undefined, segments: [], localRows: [], localNovel: undefined, digest: undefined, ensureCard: undefined };
    const ctx = { me, host, st, win, kernel, store, bus, clock, scheduler, bond, stopPhone, uuid, state };
    const controls = createMeetSession(ctx);
    const { rows, current, clear, paused, frozen, route, enter, readMeet, updateMeet } = controls;
    const view = createTurnView(ctx, controls);
    const journal = createTurnJournal(ctx, controls);
    const generation = createTavernGeneration(ctx, controls, journal);
    const { openingContext } = generation;
    const { send, change, stop, appendPair, openVisit } = createMeetTurns(ctx, controls, journal, view, generation);
    const removal = createMeetRemoval(ctx, controls);
    const { leave, recover, status } = createMeetCloseout(ctx, controls, view, journal, removal);
    const { listMeets, removeMeet, collectMeet } = removal;
    const { capsuleOf } = view;
    let off = [], retry = null;
    const active = () => {
        const s = controls.observed();
        return s && { lifeId: s.lifeId, contactId: s.contactId, sessionId: s.sessionId };
    };
    const dedicatedChat = () => findMeetChat(store.getSettings(), current());
    // 人生删除后绑定会消失，酒馆里的旧文件仍保留预留命名。
    const isDedicatedChat = () => {
        const home = current();
        return !!dedicatedChat() || (!home?.isGroup && /^Live-(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|.+-线下模式-[a-f0-9]{16})$/i.test(home?.chatId ?? ''));
    };
    const contactName = ({ lifeId, contactId }) => shownName(meetLife(store.getSettings(), lifeId)?.phone?.contacts?.[contactId]);

    return {
        /** localNovel：独立版自己写长文；digest：把这次见面压成总结；ensureCard：没有角色卡就建一张。 */
        setHelpers(helpers) { Object.assign(state, helpers); },
        api: { image: view.image, pages: view.pages, active, dedicatedChat, isDedicatedChat, contactName, route, enter, send, change, stop, leave, recover, status, readMeet, updateMeet, listMeets, removeMeet, collectMeet },
        appendPair, openVisit, idle: () => st?.idle(), capsuleOf, openingContext, rows, current: () => state.session,
        replyFloors: () => rows().flatMap((row, index) => row.extra?.[MARK]?.role === 'reply' ? [index] : []),
        paused, frozen, hasSession: () => state.ownerPending || !!controls.observed(), ownsChat: () => sameChat(current(), controls.observed()?.chatKey),
        module: {
            id: 'life-meet',
            activate() {
                if (!st) return;
                state.ownerPending = !!st.scope;
                // 账号一时查不到就隔几秒再查，不然手机会一直当作在见面。
                const observe = async () => {
                    clearTimeout(retry);
                    await controls.observe(true);
                    clearTimeout(retry);
                    if (state.ownerPending && off.length) { retry = setTimeout(observe, 3000); retry.unref?.(); }
                };
                void observe();
                void st.takeOffLeftover?.();
                const sync = async event => {
                    if (event.key?.startsWith(JOURNAL + ':v2:') || event.key == null) void controls.observe();
                    if (!event.key?.startsWith(VIEW + ':v2:') || !event.newValue || state.session) return;
                    const scoped = await controls.readFresh(VIEW);
                    if (!scoped || JSON.stringify(scoped) !== event.newValue) return;
                    const { event: name, payload } = scoped;
                    bus.emit('lifeMeet:' + name, payload);
                };
                win.addEventListener('storage', sync);
                win.addEventListener('focus', observe);
                // 开手机时聊天还没载入完，上次没换回的身份要等这时才认得出。
                off = [host.on(host.eventTypes.CHAT_CHANGED, () => { clear(); void st.takeOffLeftover?.(); }), () => win.removeEventListener('storage', sync),
                    () => win.removeEventListener('focus', observe)];
            },
            async deactivate() {
                clear();
                clearTimeout(retry);
                off.splice(0).forEach(unsubscribe => unsubscribe());
                if (state.job?.phase === 'generating') {
                    state.job.stopped = true;
                    if (state.job.abort) state.job.abort();
                    else if (sameChat(current(), state.session.chatKey)) await st.stop();
                }
                await state.job?.done.catch(() => {});
                if (state.session) { state.session = null; state.retryCommit = null; state.release?.(); state.release = null; }
            },
            cleanupWhenDisabled: clear,
        },
    };
}
