import { parseBondPlan } from '../../memory/bond-lines.js';
import { askBond, bondPrompt } from './model.js';

/** 同世、同层共用的计划要求。canWrite=false 时不给寄信这一项。 */
export function bondPlanInput(settings, relationship, { canWrite = false, declined = false } = {}) {
    return bondPrompt(settings, 'bond_plan', {
        relationship: bondPrompt(settings, 'bond_relationship', { mine: relationship.mine, theirs: relationship.theirs })
            + (declined ? bondPrompt(settings, 'bond_plan_declined') : ''),
        letterOption: canWrite ? bondPrompt(settings, 'bond_plan_letter') : '',
    });
}

export async function requestBondPlan(ctx, { lifeId, scope, contactId, relationship, canWrite, declined }) {
    const text = await askBond(ctx, {
        lifeId, scope, contactId, purpose: 'bond-plan', allowEmpty: true,
        input: bondPlanInput(ctx.getSettings(), relationship, { canWrite, declined }),
    });
    if (text == null) return [];
    return parseBondPlan(text).filter(({ act }) => canWrite || act.kind !== 'letter');
}
