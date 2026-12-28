import { clearBondPlan } from './plan.js';
import { voidOpenVisits } from './state.js';

export const expiringBond = bond => bond?.theirs === 'blocked' && bond.until > 0;

export async function expireBonds(scope, now, bus) {
    if (!Object.values(scope.getPhoneState()?.threads ?? {}).some(t => expiringBond(t.bond) && t.bond.until <= now)) return;
    const discovered = await scope.mutatePhone(p => {
        const ids = [];
        for (const [id, { bond }] of Object.entries(p.threads)) {
            if (!expiringBond(bond) || bond.until > now) continue;
            if (bond.found) ids.push(id);
            bond.theirs = 'ok';
            bond.found = false;
            bond.until = 0;
            if (bond.mine === 'ok') {
                delete p.threads[id].bondSince;
                clearBondPlan(p, id);
                voidOpenVisits(bond);
            }
        }
        return ids;
    });
    for (const contactId of discovered) bus.emit('bond:changed', { contactId });
}
