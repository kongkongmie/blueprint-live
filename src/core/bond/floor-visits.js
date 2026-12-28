import { bondReturns } from './plan.js';
import { isGreetingRow, isRecordRow } from '../../storage/floor-replay.js';
import { renderTemplate, resolvePrompt } from '../../memory/prompts.js';
import { reject } from '../floor/floor-context.js';

export function visitStoryGuide(rows, index) {
    for (let i = index - 1; i >= 0; i--) {
        const row = rows[i];
        if (!row || row.is_system || row.is_hidden || row.extra?.isHidden || isRecordRow(row) || isGreetingRow(row)) continue;
        return row.is_user ? row.extra?.blueprintLiveVisit : undefined;
    }
}

export function createFloorVisits(floor, position, bond) {
    const { ctx, bus, host, kernel, session, getSettings, busy, state } = floor;
    let running = false;
    let dispatched = null;
    let display = null;
    const prompt = (id, values) => renderTemplate(resolvePrompt(id, getSettings()).text, values);

    function available() {
        if (!display?.open() || !kernel.isEnabled() || kernel.isFrozen?.() || !ctx.inStoryPhone() || busy()) return null;
        const st = position.status();
        if (!st.active || !st.gated || st.historical || st.readOnly) return null;
        const view = ctx.getComposedState();
        const stay = ctx.api?.stay?.get();
        if (Object.values(view.contacts).some(c => c.meetingSession?.active)
            || ctx.api?.call?.get() || (stay && stay.phase !== 'ended')) return null;
        const s = position.scope();
        if (!s) return null;
        const bonds = bond.read(s, s.index, session.read({ through: s.index, limit: 0 }).events);
        const settings = getSettings();
        const next = [...bonds].flatMap(([contactId, relation]) => relation.visits
            .filter(v => v.status === 'open' && (!v.bondPlan || bondReturns(settings) && v.at >= (settings.rules?.bondReturnStops?.at(-1) ?? 0))).map(v => ({ ...v, contactId }))).sort((a, b) => a.at - b.at)[0];
        return next && view.contacts[next.contactId] ? { s, next, name: view.contacts[next.contactId].name } : null;
    }

    async function check() {
        if (running || !host.requestStoryTurn) return;
        const selected = available();
        if (!selected) return;
        const { s, next, name } = selected;
        const ui = display;
        const visit = { id: next.id, charName: name, place: next.place, intent: next.intent };
        const validate = () => {
            if (!kernel.isEnabled() || kernel.isFrozen?.() || !ctx.inStoryPhone() || host.getChat() !== s.rows
                || host.getChatId() !== s.chatId || busy() || position.scope()?.snapshot?.version !== s.snapshot?.version
                || position.scope()?.row !== s.row || s.row.swipe_id !== s.snapshot?.swipeId) throw reject('来访等待期间正文已变化');
        };
        running = true;
        try {
            await ui.show(next);
            if (display !== ui || available()?.next.id !== next.id) return;
            validate();
            ui.close();
            dispatched = { visit, row: s.row, rows: s.rows };
            await host.requestStoryTurn({ guide: prompt('bond_floor_visit_guide', {}), validate, visit });
        } catch (error) {
            kernel.logger.warn?.('[蓝图Live] 来访续写未完成', error?.message);
        } finally {
            running = false;
            dispatched = null;
        }
    }

    function wake() {
        queueMicrotask(() => { void state.draftFlush.then(check).catch(() => {}); });
    }

    return {
        attach(ui) {
            display = ui;
            const off = ['floor:changed', 'message:typing', 'enabled:changed', 'call:changed', 'stay:changed', 'meet:ended', 'lifeMeet:stopped'].map(event => bus.on(event, wake));
            wake();
            return () => { if (display === ui) display = null; for (const unsubscribe of off) unsubscribe(); };
        },
        wake,
        storyPrompt({ type }) {
            if (!kernel.isEnabled() || !ctx.inStoryPhone()) return '';
            const rows = host.getChat() ?? [];
            const latest = position.latestStory(rows);
            const visit = type === 'normal' && dispatched?.rows === rows && dispatched.row === state.gen?.row
                ? dispatched.visit : ['regenerate', 'swipe'].includes(type) ? visitStoryGuide(rows, latest) : null;
            return visit ? prompt('bond_visit_open', visit) : '';
        },
    };
}
