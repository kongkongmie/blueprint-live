import { createThread, makeId } from '../../storage/schema.js';
import { LiveError } from '../errors.js';
import { createBondAnswer } from './answer.js';
import { bondReturns, clearBondPlan, createBondPlan, registerBondArrivals } from './plan.js';
import { bondReason, bondView, emptyBond, voidOpenVisits } from './state.js';

const reject = text => { throw new LiveError('rejected', text); };
const trim = (items, max, active) => {
    while (items.length > max) {
        const done = items.findIndex(item => item.status !== active);
        items.splice(done < 0 ? 0 : done, 1);
    }
};
const cleanLines = lines => (Array.isArray(lines) ? lines : []).map(line => String(line).trim()).filter(Boolean).slice(0, 3);

export function createBondApi(ctx) {
    const { store, kernel, clock, bus, getComposedState, getSettings, scheduler, getFloor } = ctx;
    const modelAnswer = ctx.subApi && createBondAnswer(ctx);
    const modelPlan = ctx.subApi && createBondPlan(ctx);
    const asking = new Set(); // 正在等 TA 答复的申请，等的时候不给「重试」
    function view(contactId) {
        const shown = bondView(getComposedState().threads[contactId]?.bond);
        return shown.pendingMine && asking.has(shown.pendingMine.id) ? { ...shown, pendingMine: { ...shown.pendingMine, retryable: false } } : shown;
    }

    async function change(contactId, update, event = 'bond:changed', notify = () => true, { lifeId = store.getLifeId(), plan } = {}) {
        kernel.guard();
        const scope = store.scoped(lifeId);
        const current = lifeId === store.getLifeId();
        const contact = (current ? getComposedState() : scope.getPhoneState()).contacts[contactId];
        if (!contact || contactId === 'brain' || contact.isBrain || contact.kind === 'group') reject('只有普通联系人可以修改好友关系');
        const floor = current && getFloor?.();
        const onFloor = floor?.owns(contactId);
        const result = onFloor ? await floor.change(contactId, update, plan) : await scope.mutatePhone(p => {
            if (!p.contacts[contactId]) reject('联系人已不存在');
            const thread = p.threads[contactId] ??= createThread(contactId);
            const bond = thread.bond ??= emptyBond();
            const now = clock.now();
            const before = bondReason(bond);
            const result = update(bond, now, p);
            if (before && !bondReason(bond)) clearBondPlan(p, contactId);
            if (!before && bondReason(bond)) modelPlan?.schedule(p, contactId, lifeId, now);
            if (bondReason(bond)) {
                if (!before) thread.bondSince = now;
                for (const plan of p.plannedMessages ?? []) {
                    if (plan.contactId === contactId && ['pending', 'needs_rewrite'].includes(plan.status)) plan.status = 'voided';
                }
            } else {
                delete thread.bondSince;
                if (before) voidOpenVisits(bond);
            }
            return result;
        });
        if (!onFloor) {
            scheduler.syncHeartbeat();
            ctx.arrivals?.arm();
        }
        if (notify(result)) bus.emit(event, event === 'bond:request' ? { contactId, held: result.held } : { contactId });
        return result;
    }

    const restore = b => {
        b.mine = b.theirs = 'ok';
        b.until = 0;
        b.found = false;
        for (const r of b.requests) if (r.status === 'pending') r.status = 'ignored';
    };
    const makeRequest = (from, lines, at, held = false) => ({ id: makeId('bond', at), from, lines: cleanLines(lines), at, status: 'pending', held, reply: '' });
    const addRequest = (b, r) => { b.requests.push(r); trim(b.requests, 30, 'pending'); return structuredClone(r); };
    const receiveRequest = (b, at, lines) => addRequest(b, makeRequest('them', lines, at, b.mine === 'blocked'));
    const receiveVisit = (b, at, { place, intent, encounter, bondPlan }) => {
        const visit = { id: makeId('visit', at), place, intent, at, status: 'open', ...(encounter && { encounter }), ...(bondPlan && { bondPlan }) };
        b.visits.push(visit);
        trim(b.visits, 10, 'open');
        return structuredClone(visit);
    };

    async function planAfter(id, update, plan) {
        await change(id, update, undefined, undefined, { plan });
    }

    const service = {
        api: {
            view,
            async setReturns(enabled) {
                kernel.guard();
                await store.mutateSettings(settings => {
                    if (bondReturns(settings) === !!enabled) return;
                    settings.rules.bondReturn = !!enabled;
                    if (enabled) return;
                    (settings.rules.bondReturnStops ??= []).push(clock.now());
                    for (const phone of [settings.phone, ...Object.values(settings.lives ?? {}).map(life => life.phone)]) {
                        if (!phone) continue;
                        for (const contactId of Object.keys(phone.threads)) clearBondPlan(phone, contactId);
                    }
                });
                ctx.arrivals?.arm();
                bus.emit('bond:changed', {});
            },
            inbox() {
                const list = [], held = [];
                const state = getComposedState();
                for (const [contactId, thread] of Object.entries(state.threads)) {
                    if (!state.contacts[contactId]) continue;
                    for (const r of thread.bond?.requests ?? []) {
                        if (r.from === 'them') (r.held ? held : list).push({ ...structuredClone(r), contactId });
                    }
                }
                list.sort((a, b) => b.at - a.at);
                held.sort((a, b) => b.at - a.at);
                return { list, held, count: list.filter(r => r.status === 'pending').length };
            },
            remove: id => planAfter(id, b => {
                if (b.mine !== 'ok') return false;
                b.mine = 'deleted';
                return true;
            }, 'disconnect'),
            block: id => planAfter(id, b => {
                if (b.mine === 'blocked') return false;
                b.mine = 'blocked';
                return true;
            }, 'disconnect'),
            unblock: id => change(id, b => { if (b.mine === 'blocked') b.mine = 'ok'; }),
            addBack: id => change(id, b => {
                if (b.mine === 'blocked') return false;
                if (b.theirs !== 'ok') {
                    b.found = true;
                    return false;
                }
                if (b.mine === 'deleted') restore(b);
                return b.mine === 'ok';
            }),
            restore: id => change(id, restore),
            request: async (id, lines) => {
                const floor = getFloor?.();
                if (floor?.owns(id)) {
                    kernel.guard();
                    const b = getComposedState().threads[id]?.bond ?? emptyBond();
                    if (bondReason(b) !== 'deleted') reject('当前无法发送好友申请');
                    const pending = b.requests.find(r => r.from === 'me' && r.status === 'pending');
                    if (pending) return Promise.resolve(structuredClone(pending));
                    const request = makeRequest('me', lines, clock.now());
                    return floor.request(id, request).then(() => request);
                }
                const lifeId = store.getLifeId(), scope = store.scoped(lifeId);
                const request = await change(id, (b, at) => {
                    if (bondReason(b, { hidden: true }) !== 'deleted') reject('当前无法发送好友申请');
                    const pending = b.requests.find(r => r.from === 'me' && r.status === 'pending');
                    if (pending) return structuredClone(pending);
                    const entry = makeRequest('me', lines, at);
                    if (modelAnswer) entry.retryable = true;
                    return addRequest(b, entry);
                });
                if (store.getLifeId() === lifeId && modelAnswer) {
                    asking.add(request.id);
                    bus.emit('bond:changed', { contactId: id });
                    try {
                        await modelAnswer(id, request, lifeId, scope, (apply, accepted) =>
                            change(id, (bond, _at, phone) => {
                                const ids = apply(bond, phone);
                                if (accepted && bond.requests.some(item => item.id === request.id && item.status === 'accepted')) restore(bond);
                                return ids;
                            }));
                    } finally {
                        asking.delete(request.id);
                        bus.emit('bond:changed', { contactId: id });
                    }
                }
                return request;
            },
            answer: (id, requestId, status) => planAfter(id, b => {
                const r = b.requests.find(item => item.id === requestId && item.from === 'them');
                if (!r || r.status !== 'pending' || !['accepted', 'declined', 'ignored'].includes(status)) reject('这条申请无法处理');
                if (status === 'accepted' && b.mine === 'blocked') reject('请先移出黑名单');
                r.status = status;
                if (status === 'accepted') {
                    for (const own of b.requests) if (own.from === 'me' && own.status === 'pending') own.status = 'accepted';
                    restore(b);
                }
                return status === 'declined';
            }, status),
            settleVisit: (id, visitId, status, lifeId) => change(id, (b, at, phone) => {
                const visit = b.visits.find(item => item.id === visitId);
                if (!visit || visit.status !== 'open' || !['gone', 'met'].includes(status)) reject('这张邀请无法处理');
                visit.status = status;
                if (visit.bondPlan) phone.threads[id].bondContactAt = at;
            }, undefined, undefined, { lifeId }),
        },
        applyTheirs(id, { theirs, until = 0, found, undoRestore = false }, lifeId) {
            if (!['ok', 'deleted', 'blocked'].includes(theirs) || theirs !== 'ok' && !undoRestore && getSettings().rules.bondByThem === false) return;
            return change(id, b => {
                if (undoRestore && b.theirs !== 'ok') return false;
                const visible = b.found;
                if (b.theirs !== theirs) b.found = false;
                b.theirs = theirs;
                if (undoRestore) b.found = !!found;
                b.until = theirs === 'blocked' && Number.isFinite(until) ? Math.max(0, until) : 0;
                return visible && (b.found || theirs === 'ok');
            }, 'bond:changed', visible => visible, { lifeId });
        },
        receiveRequest: (id, lines) => change(id, (b, at) => receiveRequest(b, at, lines), 'bond:request'),
        receiveVisit: (id, visit) => change(id, (b, at) => receiveVisit(b, at, visit), 'bond:visit'),
        land(phone, item, now) {
            const bond = phone.threads[item.contactId]?.bond;
            const act = item.data.act;
            if (bondReason(bond) && bondReturns(getSettings()) && item.data.bondPlan) {
                const thread = phone.threads[item.contactId];
                if (!thread.bondContactAt && act.encounter && phone.arrivals.some(entry =>
                    entry.kind === 'bond-letter' && entry.contactId === item.contactId && entry.landedAt && entry.sentAt >= thread.bondSince)) {
                    thread.bondContactAt = now;
                }
                const waiting = act.encounter && bond.visits.some(visit => visit.bondPlan && visit.status === 'open');
                const earliest = waiting ? now + 86400000 : thread.bondContactAt + 86400000;
                if (earliest > now) {
                    item.at = earliest;
                    item.landedAt = 0;
                    return {};
                }
                phone.threads[item.contactId].bondContactAt = now;
            }
            item.data = {};
            item.openedAt = item.at;
            if (!bondReason(bond) || !bondReturns(getSettings())) return {};
            if (act.kind === 'request') return { held: receiveRequest(bond, item.at, act.lines).held };
            receiveVisit(bond, item.at, { ...act, bondPlan: true });
            return { visit: true };
        },
    };
    if (ctx.arrivals) registerBondArrivals({ ...ctx, bond: service, plan: modelPlan });
    return service;
}
