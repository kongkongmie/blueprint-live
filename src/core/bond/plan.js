import { resolveZoneParts } from '../../realtime/clocks.js';
import { reserveBudget } from '../../realtime/budget.js';
import { daytime } from '../mail.js';
import { requestBondPlan } from './plan-request.js';
import { bondReason } from './state.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
export const bondReturns = settings => settings.rules?.bondReturn !== false;

export function clearBondPlan(phone, contactId) {
    if (phone.threads[contactId]) delete phone.threads[contactId].bondContactAt;
    phone.arrivals = (phone.arrivals ?? []).filter(item =>
        item.contactId !== contactId || item.landedAt || !item.data?.bondPlan);
    for (const visit of phone.threads[contactId]?.bond?.visits ?? []) {
        if (visit.bondPlan && visit.status === 'open') visit.status = 'gone';
    }
}

export function createBondPlan(ctx) {
    const { store, kernel, clock, subApi, arrivals, logger, getSettings, bondRandom = Math.random } = ctx;
    const running = new Set();

    function schedule(phone, contactId, lifeId, now) {
        if (!arrivals || lifeId === 'brain' || !bondReturns(getSettings())) return;
        arrivals.put(phone, { kind: 'bond-plan', contactId, at: now + HOUR,
            data: { bondPlan: true, encounters: lifeId == null ? 0 : bondRandom() < 0.5 ? 1 : 2 } });
    }

    function due(phone, item, now) {
        if (!bondReturns(getSettings()) || !bondReason(phone.threads[item.contactId]?.bond)) {
            item.openedAt = now;
            item.data = {};
            return {};
        }
        // 到达器同步落盘。先保留下一次尝试，模型中途失败或页面关闭都还有待办。
        item.landedAt = 0;
        item.at = now + DAY;
        item.data.attempts = (item.data.attempts ?? 0) + 1;
        return { retryPlan: true };
    }

    async function run({ lifeId, contactId, id }) {
        if (running.has(id)) return;
        const scope = store.scoped(lifeId);
        const valid = () => kernel.isEnabled() && !kernel.isFrozen?.() && store.getLifeId() === lifeId && bondReturns(getSettings());
        const pending = phone => phone?.arrivals?.find(item => item.id === id && !item.landedAt);
        if (!valid()) return;
        running.add(id);
        try {
            const phone = scope.getPhoneState();
            const item = pending(phone);
            const relationship = phone?.threads[contactId]?.bond;
            if (!item || !bondReason(relationship)) return;
            const now = clock.now();
            const zone = resolveZoneParts(now, { offsetMinutes: ctx.offsetMinutes });
            const { ok } = await reserveBudget({ store: scope, getSettings, subApi, kernel, dateStr: zone.dateStr });
            if (!ok || !valid() || !pending(scope.getPhoneState())) return;
            const actions = await requestBondPlan(ctx, {
                lifeId, scope, contactId, relationship,
                canWrite: lifeId != null && item.data.attempts === 1,
                canVisit: lifeId != null && item.data.attempts === 1,
                encounters: item.data.encounters, encountersOnly: !!item.data.primaryAt, forced: !item.data.primaryAt,
            });
            const primary = actions.find(({ act }) => !act.encounter && (act.kind !== 'request' || act.lines.length));
            const encounters = actions.filter(({ act }) => act.encounter).slice(0, item.data.encounters);
            await scope.mutatePhone(p => {
                const job = pending(p);
                if (!valid() || !job || !bondReason(p.threads[contactId]?.bond)) return;
                let earliest = job.data.earliest ?? now;
                function put({ hours, act }) {
                    const at = daytime(Math.max(earliest, item.sentAt + hours * HOUR), zone.offsetMinutes);
                    const data = act.kind === 'letter' ? { ...act.letter, bondPlan: true } : { act, bondPlan: true };
                    arrivals.put(p, { kind: 'bond-' + act.kind, contactId, at, data });
                    earliest = at + DAY;
                    return at;
                }
                if (!job.data.primaryAt && primary) job.data.primaryAt = put(primary);
                if (!job.data.primaryAt) return;
                for (const action of encounters) put(action);
                job.data.encounters -= encounters.length;
                job.data.earliest = earliest;
                if (!job.data.encounters) p.arrivals = p.arrivals.filter(entry => entry.id !== id);
            });
        } catch (error) {
            if (error?.kind !== 'empty') logger?.warn?.('[蓝图Live] 好友后续计划保存失败', error);
        } finally {
            running.delete(id);
            arrivals.arm();
        }
    }

    return { schedule, due, run };
}

export function registerBondArrivals({ arrivals, bond, bus, plan }) {
    for (const name of ['request', 'visit']) arrivals.handle('bond-' + name, bond.land);
    if (plan) arrivals.handle('bond-plan', plan.due);
    bus.on('arrival:landed', event => {
        const { kind, contactId, held } = event;
        if (kind === 'bond-plan' && event.retryPlan) void plan?.run(event);
        if (kind === 'bond-request' && held !== undefined) bus.emit('bond:request', { contactId, held });
        if (kind === 'bond-visit' && event.visit) bus.emit('bond:visit', { contactId });
    });
}
