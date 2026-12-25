import { readFloor } from '../../storage/floor-replay.js';
import { patchFloorPhone } from '../../memory/floor-phone.js';
import { reject } from './floor-context.js';

export function createFloorSummary(floor, { scope, status, locate }) {
    const { kernel, session, state, changed } = floor;

    /** 正文里的手机消息（正则 21）直接落进本层：按楼内指纹去重，只写一次。 */
    async function importStory(items) {
        const s = scope({ floorIndex: status().latestIndex });
        if (!s || s.snapshot?.floorIndex !== s.index || state.gen || !patchFloorPhone(s.row.mes, null).ok) return 0;
        const id = 'story:regex21';
        const entries = readFloor(s.row)?.entries ?? [];
        const old = entries.find(e => e.id === id)?.messages ?? [];
        const comparable = list => JSON.stringify(list.map(({ createdAt, storyImportRef, ...m }) => m));
        if (!entries.some(e => e.id?.startsWith('story:r21-')) && comparable(old) === comparable(items)) return 0;
        const result = await session.commit(s.snapshot, { type: 'storyImport', entry: { id, messages: items } });
        if (!result.ok) return 0;
        changed();
        return items.length;
    }

    async function restoreSummary(expectedFloor) {
        kernel.guard();
        const loc = locate();
        const st = status();
        if (expectedFloor && ['chatId', 'floorIndex', 'swipeId', 'summaryVersion'].some(k => st[k] !== expectedFloor[k])) {
            throw reject('当前楼层、候选或手机摘要已变化，请重新确认');
        }
        if (!loc?.snapshot || !st.gated || !st.canRestoreSummary) throw reject('当前楼层没有可撤回的手机摘要');
        const result = await session.commit(loc.snapshot, null, { restore: true });
        if (!result.ok) throw reject(`摘要撤回失败（${result.reason}）`);
        changed();
    }

    return { importStory, restoreSummary };
}
