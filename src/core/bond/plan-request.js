import { parseBondPlan } from '../../memory/bond-lines.js';
import { askBond, bondPrompt } from './model.js';

/** 同世、同层共用的计划要求。canWrite=false 时不给寄信这一项。 */
export function bondPlanInput(settings, relationship, { canWrite = false, declined = false, canVisit = false, encounters = 0, encountersOnly = false, forced = false } = {}) {
    return { id: 'bond_plan', vars: {
        relationship: bondPrompt(settings, 'bond_relationship', { mine: relationship.mine, theirs: relationship.theirs })
            + (declined ? bondPrompt(settings, 'bond_plan_declined') : '')
            + (forced ? bondPrompt(settings, 'bond_plan_required') : '')
            + (encountersOnly ? bondPrompt(settings, 'bond_plan_encounters_only')
                : !canVisit ? bondPrompt(settings, 'bond_plan_phone_only') : '')
            + (encounters ? bondPrompt(settings, 'bond_plan_encounters', { count: encounters }) : ''),
        letterOption: canWrite ? bondPrompt(settings, 'bond_plan_letter') : '',
    } };
}

export async function requestBondPlan(ctx, { lifeId, scope, contactId, relationship, canWrite, canVisit = false, declined, encounters, encountersOnly, forced }) {
    const text = await askBond(ctx, {
        lifeId, scope, contactId, purpose: 'bond-plan', allowEmpty: true, priority: 'background',
        bondTask: bondPlanInput(ctx.getSettings(), relationship, { canWrite, declined, encounters, encountersOnly, forced, canVisit }),
    });
    if (text == null) return [];
    return parseBondPlan(text).filter(({ act }) => (canWrite || act.kind !== 'letter') && (canVisit || act.kind !== 'visit' || act.encounter));
}
