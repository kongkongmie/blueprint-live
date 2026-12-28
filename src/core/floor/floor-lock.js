import { patchFloorPhone } from '../../memory/floor-phone.js';
import { FLOOR_KEY, readFloor } from '../../storage/floor-replay.js';

/** 手机为什么只能看：一个原因一句话，能恢复的写出怎么恢复。界面和报错都用这里的话。 */
export const LOCK_NOTES = {
    historical: '正在回看历史楼，手机只读；回到最新楼才能操作',
    'no-summary': '这楼正文没有写摘要，手机暂时只能看；补上摘要或重新生成这楼就能用',
    'bad-summary': '这楼的摘要格式不对，手机暂时只能看；改好摘要或重新生成这楼就能用',
    narrator: '最后一楼是旁白，手机暂时只能看；等 TA 写出下一楼就能用',
    record: '这楼的手机记录读不出来，暂时只能看；换个候选或接着写下一楼就能用',
    loading: '正文还没加载好，稍等一下再试',
};

/** 正在看的这一楼为什么不能写；能写时为 null。票据为空时，不是记录坏了，就是末尾有旁白。 */
export function lockReason(row, { historical, snapshot, index }) {
    if (historical) return 'historical';
    if (snapshot?.floorIndex !== index) return row.extra?.[FLOOR_KEY] != null && !readFloor(row) ? 'record' : 'narrator';
    const summary = patchFloorPhone(row.mes, null);
    return summary.ok ? null : summary.reason === 'missing-summary' ? 'no-summary' : 'bad-summary';
}
