import { bondReturns } from './plan.js';
import { takeBond } from '../../memory/bond-lines.js';
import { resolvePrompt } from '../../memory/prompts.js';
import { bondDelta } from './floor.js';
import { bondReason, emptyBond, voidOpenVisits } from './state.js';

export function floorBondReply(raw, { bond = emptyBond(), request, settings, storyAt, id, now }) {
    const { text, act } = takeBond(raw, { awaiting: !!request });
    const after = structuredClone(bond);
    if (request) {
        const saved = structuredClone(request);
        saved.status = act?.kind === 'answer' ? act.verdict : 'ignored';
        saved.reply = act?.kind === 'answer' ? act.line : '';
        const slot = after.requests.findIndex(r => r.id === request.id);
        if (slot < 0) after.requests.push(saved);
        else after.requests[slot] = saved;
        if (saved.status === 'accepted') after.mine = after.theirs = 'ok';
    } else if (act?.kind === 'request' && bondReason(bond)) {
        after.requests.push({ id: id(), from: 'them', lines: act.lines, at: now, status: 'pending', held: bond.mine === 'blocked', reply: '' });
        if (after.requests.length > 30) after.requests.splice(Math.max(0, after.requests.findIndex(r => r.status !== 'pending')), 1);
    } else if (act?.kind === 'visit' && (!bondReason(bond) || bondReturns(settings))) {
        after.visits.push({ id: id(), place: act.place, intent: act.intent, at: now, status: 'open',
            ...(bondReason(bond) && { bondPlan: true }) });
        if (after.visits.length > 10) after.visits.splice(Math.max(0, after.visits.findIndex(v => v.status !== 'open')), 1);
    } else if (settings.rules.bondByThem !== false && ['delete', 'block', 'restore'].includes(act?.kind)) {
        const theirs = { delete: 'deleted', block: 'blocked', restore: 'ok' }[act.kind];
        if (theirs !== after.theirs) after.found = false;
        after.theirs = theirs;
        after.until = act.hours && storyAt ? storyAt + act.hours * 3600000 : 0;
    }
    if (bondReason(bond) && !bondReason(after)) voidOpenVisits(after);
    const delta = bondDelta(bond, after);
    if (!bondReason(bond) && bondReason(after)) {
        delta.planAttempt = id();
        delta.planAt = now;
    }
    const show = request ? after.requests.find(r => r.id === request.id)?.status === 'accepted' : !bondReason(bond);
    return { text: show ? text : '', delta: Object.keys(delta).length ? delta : null };
}

export function floorBondPrompt(settings, bond, request) {
    if (request) return { bondTask: { id: 'bond_answer' } };
    if (bondReason(bond)) return { bondTask: { id: 'bond_floor_disconnected' } };
    return { bondChat: settings.rules.bondByThem === false ? '' : resolvePrompt('bond_chat', settings).text };
}
