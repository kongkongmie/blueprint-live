// 用户替 TA 改状态和拍一拍，自己的拍一拍也在这里改；或者关掉「让 TA 自己改」。
import { cleanOwn } from '../../memory/own-line.js';
import { personAt } from '../avatar/api.js';
import { owner } from '../avatar/state.js';
import { OWN_KEYS, ownText, setOwn } from './state.js';

export function ownApi(ctx) {
    const { clock, store, bus } = ctx;
    const known = key => { if (!OWN_KEYS.includes(key)) throw new Error('没有这一项'); };
    function inspect(id) {
        const { person, target, readOnly } = personAt(ctx, id);
        return { target, readOnly, ...Object.fromEntries(OWN_KEYS.map(key => [key, { text: ownText(person, key), auto: person[key + 'Auto'] !== false }])) };
    }
    /** patch：text 改内容（'' 是清掉），auto 改开关。没变的不写，免得白白占住一小时。 */
    async function change(id, target, key, { text, auto } = {}) {
        known(key);
        const verify = () => {
            ctx.kernel.guard();
            const now = personAt(ctx, id);
            if (now.readOnly || JSON.stringify(now.target) !== JSON.stringify(target)) throw new Error('请回到原来的最新聊天再改');
            return now;
        };
        const { state, person } = verify();
        const next = text === undefined ? undefined : cleanOwn(key, text);
        const write = next !== undefined && next !== ownText(person, key);
        const { floor } = state;
        const inFloor = write && id !== 'me' && floor?.gated && floor.threadIds.includes(id);
        if (inFloor) await ctx.floor.setOwn(id, key, next);
        if (auto !== undefined && id !== 'me' || write && !inFloor) await store.mutatePhone(p => {
            const saved = owner(p, id);
            if (write && !inFloor) setOwn(saved, key, next, clock.now(), true);
            if (auto !== undefined && id !== 'me') saved[key + 'Auto'] = !!auto;
        });
        bus.emit('contact:changed', { contactId: id });
        if (id === 'me') bus.emit('world:changed', { identity: true });
        if (id === 'brain') bus.emit('brain:changed', {});
    }
    return { inspect, change };
}
