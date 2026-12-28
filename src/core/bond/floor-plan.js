import { reserveBudget } from '../../realtime/budget.js';
import { resolveZoneParts } from '../../realtime/clocks.js';
import { bondReturns } from './plan.js';
import { parseBondPlan } from '../../memory/bond-lines.js';
import { isGreetingRow, isRecordRow } from '../../storage/floor-replay.js';
import { bondPlanInput } from './plan-request.js';
import { bondReason, emptyBond, voidOpenVisits } from './state.js';

export function scheduleFloorPlan(raw, random = Math.random) {
    let previous = 1;
    return parseBondPlan(raw.split(/\r?\n/).filter(line => !/后\s*寄信\s*[:：]/.test(line)).join('\n'))
        .filter(({ act }) => act.kind === 'request' || act.kind === 'visit')
        .map(action => {
            const base = Math.min(5, 1 + Math.floor(Math.log2(1 + action.hours / 6)));
            previous = Math.max(previous, Math.min(6, base + Math.floor(random() * 2)));
            return { ...action, floors: previous };
        });
}

export function floorPlanReplay({ rows, storyAt, episodes, arrivals, jobs, stops = [] }) {
    const since = stops.at(-1) ?? 0;
    let cursor = -1;
    let count = 0;
    const pending = new Map();
    return {
        advance(through, bonds) {
            for (; cursor < Math.min(through, rows.length - 1);) {
                const row = rows[++cursor];
                if (!row || row.is_user || row.is_system || row.is_hidden || row.extra?.isHidden
                    || row.extra?.type === 'narrator' || isRecordRow(row) || isGreetingRow(row)) continue;
                count++;
                if (!pending.size) continue;
                const time = storyAt(cursor);
                for (const [id, queue] of pending) {
                    const bond = bonds.get(id);
                    if (bond.theirs === 'blocked' && bond.until > 0 && time >= bond.until) {
                        Object.assign(bond, { theirs: 'ok', found: false, until: 0 });
                        if (!bondReason(bond)) {
                            episodes.delete(id);
                            jobs?.delete(id);
                            pending.delete(id);
                            voidOpenVisits(bond);
                            continue;
                        }
                    }
                    while (queue.length) {
                        const next = queue[0];
                        if (next.cancelAt) {
                            const renderedAt = Number(row.send_date) || Date.parse(row.send_date) || Infinity;
                            if (renderedAt >= next.cancelAt) {
                                queue.shift();
                                continue;
                            }
                        }
                        if (next.count === count || (count - next.count < next.floors && (!next.time || time < next.time + next.hours * 3600000))) break;
                        queue.shift();
                        const { act, key, at } = next;
                        const request = act.kind === 'request';
                        const held = request && bond.mine === 'blocked';
                        const item = request
                            ? { id: key, at, lines: structuredClone(act.lines), from: 'them', status: 'pending', held, reply: '' }
                            : { id: key, at, place: act.place, intent: act.intent, status: 'open' };
                        const list = request ? bond.requests : bond.visits;
                        list.push(item);
                        if (list.length > (request ? 30 : 10)) list.splice(Math.max(0, list.findIndex(entry => entry.status !== item.status)), 1);
                        arrivals?.push({ contactId: id, key, request, held });
                    }
                    if (!queue.length) pending.delete(id);
                }
            }
        },
        apply(id, bond, delta, event, index) {
            if (!bondReason(bond)) {
                episodes.delete(id);
                jobs?.delete(id);
                if (pending.delete(id)) voidOpenVisits(bond);
                return;
            }
            if (delta.planAttempt) episodes.set(id, delta.planAttempt);
            if (delta.resetFound && !episodes.has(id) && event.id) {
                episodes.set(id, event.id);
                if (event.at >= since) jobs?.set(id, { attempt: event.id, relation: bond });
            }
            if (jobs && delta.planAttempt && (delta.planAt ?? event.at ?? 0) >= since) jobs.set(id, { attempt: delta.planAttempt, relation: bond });
            if (!delta.plan || episodes.get(id) !== delta.plan.attempt) return;
            jobs?.delete(id);
            const queue = pending.get(id) ?? [];
            queue.push(...delta.plan.actions.map((action, i) => ({
                ...action, count, time: storyAt(index), at: delta.plan.at + i, key: 'floor-plan:' + event.id + ':' + i,
                cancelAt: stops.find(stop => stop >= delta.plan.at) ?? 0,
            })));
            if (queue.length) pending.set(id, queue);
        },
    };
}

export function planAttempt(kind, before = emptyBond(), after, previous) {
    if (kind === 'disconnect' && !bondReason(before) && bondReason(after) && !previous) return 1;
    return 0;
}

export function createFloorPlanWriter(floor, position, promptFor) {
    const { ctx, kernel, subApi, getSettings, session, clock, locked, busy, changed } = floor;
    const running = new Set();
    const valid = snapshot => bondReturns(getSettings()) && kernel.isEnabled() && !kernel.isFrozen?.() && ctx.inStoryPhone()
        && !position.status().historical && session.fresh(snapshot);
    return async (s, snapshot, attempt, relation, id) => {
        const key = JSON.stringify([s.chatId, s.thread.id, attempt]);
        if (running.has(key)) return;
        running.add(key);
        try {
            if (!valid(snapshot) || !subApi.status({ manual: false }).configured) return;
            const dateStr = resolveZoneParts(clock.now(), { offsetMinutes: ctx.offsetMinutes }).dateStr;
            const budget = await reserveBudget({ store: ctx.store, getSettings, subApi, kernel, dateStr });
            if (!budget.ok || !valid(snapshot)) return;
            const bondTask = bondPlanInput(getSettings(), relation, { forced: true, canVisit: true });
            const { prompt } = promptFor(s, [], undefined, [], [], { bondTask });
            const result = await subApi.request({ messages: prompt.messages,
                manual: false, purpose: 'bond-plan', priority: 'background', allowEmpty: true });
            const actions = scheduleFloorPlan(result.text ?? '', ctx.floorPlanRandom)
                .filter(({ act }) => act.kind === 'visit' && !act.encounter || act.kind === 'request' && act.lines.length);
            if (!actions.length || !valid(snapshot) || busy()) return;
            await locked(async () => {
                const saved = await session.commit(snapshot, { type: 'event', entry: {
                    id: 'bond:' + id, events: [{ id, threadId: s.thread.id, bond: { plan: { attempt, actions, at: clock.now() } } }],
                } });
                if (saved.ok) changed();
            });
        } catch {
            // 保留待办，等正文下次推进再试。
        } finally {
            running.delete(key);
        }
    };
}
