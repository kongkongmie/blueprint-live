import { newId } from './uuid.js';
import { MARK, VIEW, sameChat } from './life-meet/meet-shared.js';
import { createMeetSession } from './life-meet/session.js';
import { createTurnView } from './life-meet/turn-view.js';
import { createTurnJournal } from './life-meet/turn-journal.js';
import { createTavernGeneration } from './life-meet/tavern-generation.js';
import { createMeetTurns } from './life-meet/turns.js';
import { createMeetCloseout } from './life-meet/closeout.js';

export { lifeMeetError, sameChat, clean as cleanMeetText } from './life-meet/meet-shared.js';

export function createLifeMeet({ me, host, kernel, store, bus, clock, scheduler, stopPhone = async () => {} }) {
    const st = host.lifeMeet;
    const win = host.window;
    const uuid = () => newId();
    const state = { session: undefined, job: undefined, opening: false, release: undefined, segments: [], localRows: [], localNovel: undefined, digest: undefined, ensureCard: undefined };
    const ctx = { me, host, st, win, kernel, store, bus, clock, scheduler, stopPhone, uuid, state };
    const controls = createMeetSession(ctx);
    const { rows, current, read, clear, paused, frozen, route, enter, readMeet, updateMeet } = controls;
    const view = createTurnView(ctx, controls);
    const journal = createTurnJournal(ctx, controls);
    const generation = createTavernGeneration(ctx, controls, journal);
    const { openingContext } = generation;
    const { send, change, stop, appendPair } = createMeetTurns(ctx, controls, journal, view, generation);
    const { leave, recover, status } = createMeetCloseout(ctx, controls, view, journal);
    const { capsuleOf } = view;
    let off = [];

    return {
        /** localNovel：独立版自己写长文；digest：把这次见面压成总结；ensureCard：没有角色卡就建一张。 */
        setHelpers(helpers) { Object.assign(state, helpers); },
        api: { route, enter, send, change, stop, leave, recover, status, readMeet, updateMeet },
        appendPair, capsuleOf, openingContext, rows, current: () => state.session,
        replyFloors: () => rows().flatMap((row, index) => row.extra?.[MARK]?.role === 'reply' ? [index] : []),
        paused, frozen, hasSession: () => !!(state.session ?? read()), ownsChat: () => sameChat(current(), (state.session ?? read())?.chatKey),
        module: {
            id: 'life-meet',
            activate() {
                if (!st) return;
                void st.takeOffLeftover?.();
                const sync = event => {
                    if (event.key !== VIEW || !event.newValue || state.session) return;
                    const { event: name, payload } = JSON.parse(event.newValue);
                    bus.emit('lifeMeet:' + name, payload);
                };
                win.addEventListener('storage', sync);
                off = [host.on(host.eventTypes.CHAT_CHANGED, clear), () => win.removeEventListener('storage', sync)];
            },
            async deactivate() {
                clear();
                off.splice(0).forEach(unsubscribe => unsubscribe());
                if (state.job?.phase === 'generating') {
                    state.job.stopped = true;
                    if (state.job.abort) state.job.abort();
                    else if (sameChat(current(), state.session.chatKey)) await st.stop();
                }
                await state.job?.done.catch(() => {});
                if (state.session) { state.session = null; state.release?.(); state.release = null; }
            },
            cleanupWhenDisabled: clear,
        },
    };
}
