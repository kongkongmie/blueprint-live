// 「过一阵才到」：信、明信片、交换日记共用。内容在用户动手那一刻就一次写好、封着；这里只管几时送到。
// 自己从不发请求。只看当前人生，离开的那段等回来时一起补到；线下模式期间时间停住，也不送。
import { makeId } from '../storage/basics.js';
import { LiveError } from '../core/errors.js';

const MAX_WAIT = 6 * 3600_000; // 定时器别拖太久，到点再算一次
const KEEP = 400;

export function createArrivals({ store, kernel, clock, bus, logger = console, paused = () => false }) {
    const handlers = new Map();
    let timer = null, running = null;
    const inLife = id => id !== 'brain';
    const items = lifeId => (inLife(lifeId) && store.scoped(lifeId).getPhoneState()?.arrivals) || [];

    function stop() { kernel.timers.clearTimeout(timer); timer = null; }
    function arm() {
        stop();
        const lifeId = store.getLifeId();
        if (!kernel.isEnabled() || !inLife(lifeId) || paused(lifeId)) return;
        const next = items(lifeId).filter(item => !item.landedAt).reduce((at, item) => Math.min(at, item.at), Infinity);
        if (next === Infinity) return;
        timer = kernel.timers.setTimeout(() => { timer = null; void settle(); }, Math.min(MAX_WAIT, Math.max(0, next - clock.now())));
    }

    /** 把到点的都送到。处理函数在同一次写入里改存档，所以「送到」和「留下痕迹」不会只成一半。 */
    function settle() {
        running ??= (async () => {
            const lifeId = store.getLifeId(), landed = [];
            if (!kernel.isEnabled() || !inLife(lifeId) || paused(lifeId)) return landed;
            const now = clock.now();
            if (!items(lifeId).some(item => !item.landedAt && item.at <= now)) return landed;
            await store.scoped(lifeId).mutatePhone(phone => {
                landed.length = 0;
                phone.arrivals = phone.arrivals.filter(item => phone.contacts[item.contactId]);
                for (const item of phone.arrivals.filter(entry => !entry.landedAt && entry.at <= now).sort((a, b) => a.at - b.at)) {
                    item.landedAt = item.at;
                    const extra = handlers.get(item.kind)?.(phone, item, now);
                    landed.push({ lifeId, id: item.id, kind: item.kind, contactId: item.contactId, ...extra });
                }
            });
            for (const event of landed) bus.emit('arrival:landed', event);
            return landed;
        })().catch(error => { logger.warn?.('[蓝图Live] 没能送到', error); return []; }).finally(() => { running = null; arm(); });
        return running;
    }

    bus.on('context:changed', () => void settle());
    for (const event of ['lifeMeet:started', 'lifeMeet:left']) bus.on(event, () => void settle());

    return {
        /** kind → (phone, item, now) => 附加到事件上的字段。只许同步改 phone，不许发请求。 */
        handle(kind, land) { handlers.set(kind, land); },
        /** 在调用方自己的 mutatePhone 里用，和寄出那一刻的其他改动一起落盘；写完记得 arm()。 */
        put(phone, { kind, contactId, at, data = {} }) {
            if (!phone.contacts[contactId]) throw new LiveError('unknown', '找不到这位联系人');
            if (!Number.isFinite(at)) throw new TypeError('送达时间无效');
            const item = { id: makeId(kind, clock.now()), kind, contactId, sentAt: clock.now(), at, landedAt: 0, openedAt: 0, data };
            phone.arrivals ??= [];
            phone.arrivals.push(item);
            // 太多时先丢最早拆过的；没拆的、在路上的永远留着。
            while (phone.arrivals.length > KEEP) {
                const at = phone.arrivals.findIndex(entry => entry.openedAt);
                if (at < 0) break;
                phone.arrivals.splice(at, 1);
            }
            return item;
        },
        list: ({ kind, contactId, landed } = {}) => structuredClone(items(store.getLifeId()).filter(item =>
            (!kind || item.kind === kind) && (!contactId || item.contactId === contactId) && (landed === undefined || !!item.landedAt === landed))),
        /** 给界面看的存档：没到的只留时间和种类，内容抹掉。 */
        sealed: phone => phone?.arrivals?.some(item => !item.landedAt)
            ? { ...phone, arrivals: phone.arrivals.filter(item => item.landedAt || !item.data?.bondPlan).map(item => item.landedAt ? item : { ...item, data: {} }) } : phone,
        async open(id) {
            const lifeId = store.getLifeId();
            if (!items(lifeId).some(item => item.id === id && item.landedAt && !item.openedAt)) return;
            await store.scoped(lifeId).mutatePhone(phone => {
                const item = phone.arrivals.find(entry => entry.id === id);
                if (item) item.openedAt = clock.now();
            });
            bus.emit('arrival:opened', { lifeId, id });
        },
        async remove(id) {
            const lifeId = store.getLifeId();
            await store.scoped(lifeId).mutatePhone(phone => { phone.arrivals = (phone.arrivals ?? []).filter(item => item.id !== id); });
            arm();
        },
        arm, settle,
        module: { id: 'arrivals', activate: () => void settle(), deactivate: stop, dispose: stop },
    };
}
