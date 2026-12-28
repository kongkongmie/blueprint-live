import { LiveError } from '../errors.js';

export const emptyBond = () => ({ mine: 'ok', theirs: 'ok', found: false, until: 0, requests: [], visits: [] });
export const knownMessage = msg => !!msg && msg.deliveryState !== 'refused' && !msg.bondNote;

export function bondReason(bond, { hidden = false, channel = 'chat' } = {}) {
    const sides = [bond?.mine, hidden && !bond?.found ? 'ok' : bond?.theirs];
    if (sides.includes('blocked')) return 'blocked';
    return channel !== 'weibo' && sides.includes('deleted') ? 'deleted' : '';
}

export function bondView(bond = emptyBond()) {
    const reason = bondReason(bond, { hidden: true });
    return { mine: bond.mine, theirs: bond.found ? bond.theirs : 'ok', canChat: !reason, canRequest: reason === 'deleted',
        reason, pendingMine: bond.requests.find(r => r.from === 'me' && r.status === 'pending') ?? null, visits: structuredClone(bond.visits).sort((a, b) => a.at - b.at) };
}

export function voidOpenVisits(bond) {
    for (const visit of bond.visits) if (visit.status === 'open') visit.status = 'gone';
}

export const bondText = reason => reason === 'blocked' ? '消息已发出，但被对方拒收了' : '对方还不是你的好友，先发送好友申请';

export function publicBondPhone(phone) {
    if (!phone || !Object.values(phone.threads).some(t => t.bond)) return phone;
    const threads = Object.fromEntries(Object.entries(phone.threads).map(([id, { bond, bondSince, bondPlan, bondContactAt, ...thread }]) => [id, thread]));
    return { ...phone, threads };
}

export async function assertCanChat(ctx, id, { discover = false, call = false } = {}) {
    const scope = ctx.store.scoped(ctx.store.getLifeId());
    const reason = bondReason(scope.getPhoneState()?.threads[id]?.bond);
    if (!reason) return;
    if (discover) {
        const changed = await scope.mutatePhone(p => {
            const bond = p.threads[id]?.bond;
            if (!bond || bond.theirs === 'ok' || bond.found) return false;
            bond.found = true;
            return true;
        });
        if (changed) ctx.bus.emit('bond:changed', { contactId: id });
    }
    throw new LiveError('rejected', !discover ? '当前无法继续这次聊天' : call && reason === 'blocked' ? '电话一直忙音' : bondText(reason));
}
