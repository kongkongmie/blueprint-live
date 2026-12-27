import { takeBond } from '../../memory/bond-lines.js';
import { parseReply } from '../../memory/line-protocol.js';
import { createLifeWriter } from '../life-writer.js';
import { LiveError } from '../errors.js';
import { askBond, bondPrompt } from './model.js';
import { bondReason } from './state.js';

export function createBondAnswer(ctx) {
    const { store, clock, bus, kernel, getSettings } = ctx;
    const writer = createLifeWriter(ctx, {});
    const running = new Map();

    return function answer(contactId, request, lifeId, scope, settle) {
        const key = JSON.stringify([lifeId, contactId, request.id]);
        if (running.has(key)) return running.get(key);
        const run = (async () => {
            const bond = scope.getPhoneState()?.threads[contactId]?.bond;
            const relation = bondPrompt(getSettings(), 'bond_relationship', { mine: bond?.mine, theirs: bond?.theirs });
            const text = await askBond(ctx, {
                lifeId, scope, contactId, purpose: 'bond-answer',
                input: [relation, bondPrompt(getSettings(), 'bond_answer', { lines: request.lines.join('｜') })].filter(Boolean).join('\n'),
            });
            if (text == null) return;
            const { text: ordinary, act } = takeBond(text, { awaiting: true, kinds: ['answer'] });
            if (!act) throw new LiveError('empty', 'TA 没有给出申请答复，请重试');
            const contact = scope.getPhoneState()?.contacts[contactId];
            if (!contact) return;
            const bubbles = act.verdict === 'accepted' ? parseReply(ordinary, { speaker: contact.name }).bubbles : [];
            const ids = await settle((bond, phone) => {
                if (!kernel.isEnabled() || store.getLifeId() !== lifeId || bondReason(bond) !== 'deleted') return [];
                const pending = bond.requests.find(item => item.id === request.id && item.status === 'pending');
                if (!pending) return [];
                pending.status = act.verdict;
                pending.reply = act.line;
                return act.verdict === 'accepted' ? bubbles.map(bubble => writer.leave(phone, contactId, clock.now(), bubble)) : [];
            }, act.verdict === 'accepted');
            for (const msgId of ids ?? []) bus.emit('message:added', { threadId: contactId, msgId });
        })().finally(() => running.delete(key));
        running.set(key, run);
        return run;
    };
}
