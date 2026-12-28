import { bondReturns } from './plan.js';
import { visitStoryGuide } from './floor-visits.js';
import { storyBondEvents, storyBondPrompt } from './floor-story.js';
import { bondReason, bondText, emptyBond, voidOpenVisits } from './state.js';
import { reject, uuid } from '../floor/floor-context.js';
import { floorPlanReplay, planAttempt } from './floor-plan.js';
import { isGreetingRow } from '../../storage/floor-replay.js';

const fields = ['mine', 'theirs', 'found', 'until'];
const lists = ['requests', 'visits'];

export function bondDelta(before, after) {
    const delta = {};
    for (const key of fields) if (before[key] !== after[key]) delta[key] = after[key];
    for (const key of lists) {
        const previous = new Map(before[key].map(item => [item.id, item]));
        const changes = after[key].filter(item => JSON.stringify(previous.get(item.id)) !== JSON.stringify(item))
            .map(item => ({ item, existing: previous.has(item.id) }));
        const removed = before[key].filter(item => !after[key].some(next => next.id === item.id)).map(item => item.id);
        if (changes.length || removed.length) delta[key] = { changes, removed };
    }
    return delta;
}

export function replayBonds(events, alias = id => id, storyAt = () => 0, through = Infinity, plans) {
    const bonds = new Map();
    const expire = (bond, at) => {
        if (bond.theirs === 'blocked' && bond.until > 0 && at >= bond.until) {
            Object.assign(bond, { theirs: 'ok', found: false, until: 0 });
        }
    };
    for (const event of events) {
        const { threadId, bond: delta, floorIndex } = event;
        if (!delta || floorIndex > through) continue;
        plans?.advance(floorIndex, bonds);
        const id = alias(threadId);
        const bond = bonds.get(id) ?? emptyBond();
        expire(bond, storyAt(floorIndex));
        const disconnected = bondReason(bond);
        const request = delta.storyRequest;
        if (request && ['deleted', 'blocked'].includes(bond.mine) && !bond.requests.some(r => r.id === request.id)) {
            bond.requests.push({ ...structuredClone(request), from: 'them', status: 'pending', held: bond.mine === 'blocked', reply: '' });
            if (bond.requests.length > 30) bond.requests.splice(Math.max(0, bond.requests.findIndex(r => r.status !== 'pending')), 1);
        }
        const handled = delta.requests?.changes.find(({ item, existing }) => existing
            && /^(story-apply|floor-plan):/.test(item.id)
            && (item.status === 'accepted' || (delta.planAttempt === 2 && item.status === 'declined')));
        if (handled && !bond.requests.some(r => r.id === handled.item.id && r.status === 'pending')) continue;
        if (delta.resetFound && bond.theirs !== delta.theirs) bond.found = false;
        for (const key of fields) if (Object.hasOwn(delta, key)) bond[key] = delta[key];
        for (const key of lists) {
            if (!delta[key]) continue;
            const { changes, removed } = delta[key];
            bond[key] = bond[key].filter(item => !removed.includes(item.id));
            for (const { item, existing } of changes) {
                const index = bond[key].findIndex(current => current.id === item.id);
                if (index >= 0) bond[key][index] = structuredClone(item);
                else if (!existing) bond[key].push(structuredClone(item));
            }
        }
        if (disconnected && !bondReason(bond)) voidOpenVisits(bond);
        bonds.set(id, bond);
        plans?.apply(id, bond, delta, event, floorIndex);
    }
    plans?.advance(through, bonds);
    for (const bond of bonds.values()) expire(bond, storyAt(through));
    return bonds;
}

export function createFloorBond(floor, position) {
    const { ctx, session, clock, locked, busy, changed, getBaseState, getSettings } = floor;
    const { status, scope, aliasOf, timeAt } = position;
    function storyAt(s, index) {
        const { text, source } = timeAt(s.rows, index);
        if (source === 'clock' || source === 'none') return 0;
        return Date.parse(text?.replace(' ', 'T')) || 0;
    }
    function read(s, index, events, { episodes = new Map(), arrivals, jobs } = {}) {
        const notes = storyBondEvents(s.rows, index, getBaseState(s.chatId).contacts, position.idsAt(s, index))
            .filter(event => event.bond.storyRequest || getSettings().rules.bondByThem !== false);
        const path = [...notes, ...events].sort((a, b) => a.floorIndex - b.floorIndex);
        const time = i => storyAt(s, i);
        const settings = getSettings();
        const plans = floorPlanReplay({ rows: s.rows, storyAt: time, episodes, arrivals,
            jobs: bondReturns(settings) ? jobs : undefined, stops: settings.rules.bondReturnStops });
        const bonds = replayBonds(path, id => aliasOf(s, id), time, index, plans);
        const met = new Set();
        for (let i = 0; i <= index; i++) {
            const row = s.rows[i];
            if (!row || row.is_user || row.is_system || row.is_hidden || row.extra?.isHidden || row.extra?.blueprintLive?.kind === 'chronicle_record' || isGreetingRow(row)) continue;
            const visit = visitStoryGuide(s.rows, i);
            if (visit) met.add(visit.id);
        }
        for (const bond of bonds.values()) for (const visit of bond.visits) {
            if (met.has(visit.id)) visit.status = 'met';
        }
        return bonds;
    }
    function owns(id) {
        const st = status();
        return ctx.inStoryPhone() && st.active && st.gated && st.threadIds.includes(id);
    }
    async function change(id, update, plan) {
        const blocked = busy();
        if (blocked) throw reject(blocked);
        const st = status();
        const s = scope({ threadId: id });
        if (!s || st.historical || st.readOnly || s.snapshot?.floorIndex !== s.index) throw reject(st.note || '当前楼层的好友关系只读');
        let job;
        const value = await locked(async () => {
            const episodes = new Map();
            const before = read(s, s.index, session.read({ through: s.index, limit: 0 }).events, { episodes }).get(id) ?? emptyBond();
            const after = structuredClone(before);
            const value = update(after, clock.now());
            if (bondReason(before) && !bondReason(after)) voidOpenVisits(after);
            const bond = bondDelta(before, after);
            if (!Object.keys(bond).length) return value;
            const attempt = planAttempt(plan, before, after, episodes.get(id));
            if (attempt) bond.planAttempt = attempt;
            const result = await session.commit(s.snapshot, { type: 'event', entry: {
                id: 'bond:' + uuid(), events: [{ id: uuid(), at: clock.now(), threadId: id, bond }],
            } });
            if (!result.ok) throw reject('好友关系保存失败，请刷新后重试');
            changed();
            if (attempt && bondReturns(getSettings())) job = [s, result.snapshot, attempt, after, uuid()];
            return value;
        });
        if (job) void controller.writePlan?.(...job);
        return value;
    }
    function refusal(s, input) {
        if (s.group) return null;
        const before = read(s, s.index, session.read({ through: s.index, limit: 0 }).events).get(s.thread.id);
        const reason = bondReason(before);
        if (!reason) return null;
        const note = { ...input.at(-1), id: uuid() };
        const { threadId, threadName, createdAt, displayTime, storyTime } = note;
        const messages = input.map(m => ({ ...m, deliveryState: 'refused' }));
        messages.push({ id: note.id, threadId, threadName, createdAt, displayTime, storyTime,
            from: 'system', kind: 'system_note', bondNote: reason, text: bondText(reason) });
        const events = before.theirs !== 'ok' && !before.found ? [{ id: uuid(), threadId, bond: { found: true } }] : [];
        return { type: 'event', entry: { id: 'bond:' + uuid(), messages, events } };
    }
    function storyPrompt({ type }) {
        const st = status();
        const s = st.active && st.gated ? scope({ floorIndex: st.latestIndex }) : null;
        if (!s || !ctx.inStoryPhone() || !['normal', 'continue', 'regenerate', 'swipe'].includes(type)) return '';
        const through = s.index - Number(type === 'regenerate' || type === 'swipe');
        const bonds = through < 0 ? new Map() : read(s, through, session.read({ through, limit: 0 }).events);
        return storyBondPrompt(bonds, getBaseState(s.chatId).contacts, getSettings());
    }
    const announced = new WeakMap();
    const announcedPlans = new WeakMap();
    function announceStoryRequests(index) {
        if (!floor.kernel.isEnabled() || !ctx.inStoryPhone() || !position.gate()) return;
        const s = scope({ floorIndex: index });
        if (!s || s.index !== s.latest) return;
        const seen = announced.get(s.row) ?? new Set();
        announced.set(s.row, seen);
        const events = storyBondEvents(s.rows, s.index, getBaseState(s.chatId).contacts, position.idsAt(s, s.index));
        const received = events.filter(e => e.floorIndex === s.index && e.bond.storyRequest);
        const arrivals = [], jobs = new Map();
        const bonds = read(s, s.index, session.read({ through: s.index, limit: 0 }).events, { arrivals, jobs });
        for (const [id, { attempt, relation }] of jobs) {
            if (!bondReason(relation)) continue;
            const target = scope({ threadId: id });
            if (target?.snapshot) {
                void controller.writePlan?.(target, target.snapshot, attempt, relation, uuid());
                break;
            }
        }
        const seenPlans = announcedPlans.get(s.rows) ?? new Set();
        announcedPlans.set(s.rows, seenPlans);
        for (const { contactId, key, request, held } of arrivals) {
            if (seenPlans.has(key)) continue;
            seenPlans.add(key);
            const relation = bonds.get(contactId);
            if (request && !held && relation?.requests.some(r => r.id === key && r.status === 'pending')) {
                floor.bus.emit('bond:request', { contactId, held: false });
            }
            if (!request && relation?.visits.some(v => v.id === key && v.status === 'open')) floor.bus.emit('bond:visit', { contactId });
        }
        for (const { threadId, bond: { storyRequest } } of received) {
            const contactId = aliasOf(s, threadId);
            const request = bonds.get(contactId)?.requests.find(r => r.id === storyRequest.id);
            if (request?.status !== 'pending' || seen.has(request.id)) continue;
            seen.add(request.id);
            if (!request.held) floor.bus.emit('bond:request', { contactId, held: false });
        }
    }
    const controller = { owns, change, read, refusal, storyAt, storyPrompt, announceStoryRequests };
    return controller;
}
