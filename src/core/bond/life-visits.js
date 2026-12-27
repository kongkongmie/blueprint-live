export function createLifeVisits(ctx, stage) {
    const { store, kernel, host, bus, getComposedState, subApi, bond, lifeMeet } = ctx;
    let ui, transition, running = false, attempted = null, homeRequired = false;
    function next() {
        const lifeId = store.getLifeId();
        if (!ui?.open() || !kernel.isEnabled() || kernel.isFrozen?.() || !store.getSettings().lives?.[lifeId]
            || lifeMeet.hasSession() || host.chatLoading?.() || (homeRequired && !ui.home())) return null;
        const view = getComposedState();
        if (Object.values(view.contacts).some(c => c.meetingSession?.active)
            || [ctx.api.call.get(), ctx.api.stay.get()].some(s => s && s.phase !== 'ended')) return null;
        homeRequired = false;
        const visit = Object.entries(view.threads).flatMap(([contactId, thread]) => view.contacts[contactId]
            ? (thread.bond?.visits ?? []).filter(v => v.status === 'open').map(v => ({ ...v, contactId })) : [])
            .sort((a, b) => a.at - b.at)[0];
        return visit && { ...visit, lifeId, key: JSON.stringify([lifeId, visit.contactId, visit.id]) };
    }

    async function check() {
        if (running) return;
        const visit = next();
        if (!visit || attempted === visit.key) return;
        const display = ui;
        const valid = () => ui === display && next()?.key === visit.key;
        running = true;
        try {
            if (!await lifeMeet.idle() || !valid()) return;
            const controller = new AbortController();
            transition = { controller, valid };
            await display.show(visit, controller.signal);
            if (controller.signal.aborted || !valid() || !await lifeMeet.idle() || !valid()) return;
            transition = null;
            attempted = visit.key;
            const kind = subApi.status({ manual: false }).configured ? 'stage' : 'novel';
            const { sessionId } = await lifeMeet.api.enter({ ...visit, visit: true, kind, validateVisit: valid });
            homeRequired = true;
            let opening;
            try {
                await bond.api.settleVisit(visit.contactId, visit.id, 'met', visit.lifeId);
                opening = (kind === 'stage' ? stage.openStageVisit : lifeMeet.openVisit)({ sessionId });
            } finally {
                if (ui === display && store.getLifeId() === visit.lifeId && display.open()) display.close(visit);
            }
            await opening;
        } catch {
            // 进场失败留到下次展开。已进场的首轮由书写页重试。
        } finally {
            const cancelled = transition?.controller.signal.aborted;
            transition = null;
            running = false;
            if (cancelled) wake();
        }
    }

    function wake() {
        if (!ui?.open()) attempted = null;
        if (transition && !transition.valid()) transition.controller.abort();
        queueMicrotask(() => { void check(); });
    }
    return {
        wake,
        attach(display) {
            ui = display;
            const off = ['bond:visit', 'bond:changed', 'enabled:changed', 'context:changed', 'privacy-lock:changed',
                'call:changed', 'stay:changed', 'meet:ended', 'lifeMeet:left', 'lives:changed', 'session:frozen'].map(event => bus.on(event, wake));
            for (const event of [host.eventTypes?.GENERATION_ENDED, host.eventTypes?.GENERATION_STOPPED]) {
                if (event) off.push(host.on(event, wake));
            }
            wake();
            return () => {
                off.forEach(unsubscribe => unsubscribe());
                if (ui === display) { ui = null; wake(); }
            };
        },
    };
}
