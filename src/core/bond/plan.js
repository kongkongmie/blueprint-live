import { resolveZoneParts } from '../../realtime/clocks.js';
import { daytime } from '../mail.js';
import { requestBondPlan } from './plan-request.js';
import { makeId } from '../../storage/schema.js';
import { bondReason } from './state.js';

const HOUR = 3600000;

export function createBondPlan(ctx) {
    const { store, kernel, clock, subApi, arrivals, logger, bondRandom: random = Math.random } = ctx;

    return async function plan(contactId, lifeId, followup) {
        if (!kernel.isEnabled() || !subApi.status({ manual: false }).configured) return;
        const scope = store.scoped(lifeId);
        const now = clock.now();
        const job = await scope.mutatePhone(phone => {
            const thread = phone.threads[contactId];
            if (store.getLifeId() !== lifeId || !kernel.isEnabled() || !bondReason(thread?.bond)) return;
            if (!followup && thread.bond.mine === 'ok') return;
            const state = thread.bondPlan ??= {};
            if (followup ? state.followup : state.episode) return; // 每次断开写一份，拒绝后最多再写一份
            state.episode ??= makeId('bond-plan', now);
            if (followup) state.followup = true;
            return { token: state.episode, mine: thread.bond.mine, theirs: thread.bond.theirs };
        });
        if (!job) return;
        try {
            const actions = await requestBondPlan(ctx, {
                lifeId, scope, contactId, relationship: job, canWrite: lifeId != null, declined: followup,
            });
            if (!actions.length) return;
            const factor = 0.7 * (1 + random());
            const { offsetMinutes } = resolveZoneParts(now, { offsetMinutes: ctx.offsetMinutes });
            await scope.mutatePhone(phone => {
                const thread = phone.threads[contactId];
                if (!kernel.isEnabled() || store.getLifeId() !== lifeId || thread?.bondPlan?.episode !== job.token
                    || !bondReason(thread.bond)) return;
                let lastAt = now;
                for (const { hours, act } of actions) {
                    const kind = 'bond-' + act.kind;
                    const at = Math.max(lastAt, daytime(now + Math.round(hours * factor * HOUR), offsetMinutes));
                    arrivals.put(phone, { kind, contactId, at,
                        data: act.kind === 'letter' ? { ...act.letter, bondPlan: true } : { act, bondPlan: true } });
                    lastAt = at;
                }
            });
            arrivals.arm();
        } catch (error) {
            if (error?.kind !== 'empty') logger.warn?.('[蓝图Live] 好友后续计划保存失败', error);
        }
    };
}

export function registerBondArrivals({ arrivals, bond, bus }) {
    for (const name of ['request', 'visit']) arrivals.handle('bond-' + name, bond.land);
    bus.on('arrival:landed', ({ kind, contactId, held }) => {
        if (kind === 'bond-request' && held !== undefined) bus.emit('bond:request', { contactId, held });
        if (kind === 'bond-visit') bus.emit('bond:visit', { contactId });
    });
}
