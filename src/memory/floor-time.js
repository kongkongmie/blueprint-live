// 同层剧情时间：每个正文楼取本层摘要（<meow_FM>）的 time 字段，缺了沿用上一层，再缺用故事时钟。
// 手机消息时间戳、三只钟、剧情天气都读这里；同一层里手机多聊几轮只顺延几分钟，绝不越过本层。
import { parseMeowFM } from './context-reader.js';
import { diffDateStrDays } from '../realtime/date-str.js';
import { isGreetingRow } from '../storage/floor-replay.js';
import { readStoryTime, settleStoryTime } from '../realtime/story-time.js';

export const STEP_MINUTES = 3;
export const MAX_ADVANCE_MINUTES = 15;

const isStoryRow = row => row && !row.is_user && !row.is_system && row.extra?.type !== 'narrator' && !isGreetingRow(row);

/** 本层摘要里的时间原文；没有则空串。 */
export function floorTimeField(mes) {
    const time = parseMeowFM(typeof mes === 'string' ? mes : '')?.time;
    return typeof time === 'string' ? time.trim() : '';
}

/** 到 upTo 为止每个正文楼的时间：own 本层自带，inherited 沿用上一层，none 都没有。 */
export function floorTimeline(rows, upTo = (rows?.length ?? 0) - 1) {
    const out = [];
    let last = '';
    for (let index = 0; index <= upTo && index < (rows?.length ?? 0); index++) {
        const row = rows[index];
        if (!isStoryRow(row)) continue;
        const own = floorTimeField(row.mes);
        if (own) last = own;
        out.push({ index, time: own || last, source: own ? 'own' : last ? 'inherited' : 'none' });
    }
    return out;
}

/** 在时间原文里把 HH:mm 顺延 minutes 分钟（最多到当天 23:59，不跨日）。写成一段的从结束时刻起；模糊时间原样返回。 */
export function advanceTime(text, minutes) {
    const source = settleStoryTime(text);
    const at = readStoryTime(source).start;
    if (!at || !(minutes > 0)) return source;
    const total = Math.min(23 * 60 + 59, at.total + Math.trunc(minutes));
    if (total === at.total) return source;
    const hour = Math.floor(total / 60);
    const shown = at.pm && hour > 12 ? hour - 12 : hour;
    const hh = String(shown).padStart(at.digits.length, '0');
    const from = source.indexOf(source.trim()) + at.index, colon = from + at.digits.length;
    return source.slice(0, from) + hh + source[colon] + String(total % 60).padStart(2, '0') + source.slice(colon + 3);
}

/** 本层结束到下一层开头还能走几分钟；下一层更早（隔天、倒叙）就不设限。 */
function roomBefore(own, next) {
    if (!own.end || !next.start) return Infinity;
    const span = own.span || next.span;
    const opens = next.span && next.date && next.end.total < next.start.total ? -1 : 0; // date 是结束那天
    const days = span && own.date && next.date ? diffDateStrDays(next.date, own.date) + opens : 0;
    const gap = days * 1440 + next.start.total - own.end.total;
    if (gap > 0) return gap - 1;
    const length = (own.end.total - own.start.total + 1440) % 1440;
    return span && gap >= -length ? 0 : Infinity; // 紧挨着或叠着的两段
}

/**
 * 指定楼的剧情时间。rounds = 本层手机已聊的轮数（0 = 本层原时间）。
 * text 里一段时间已收成结束时刻，base 是原文。顺延不超过 MAX_ADVANCE_MINUTES，也不越过下一个正文楼自带的时间的开头（历史楼回看时）。
 */
export function resolveFloorTime(rows, index, { rounds = 0, fallback = '', step = STEP_MINUTES } = {}) {
    const line = floorTimeline(rows, index);
    const entry = line.find(item => item.index === index);
    const base = entry?.time || String(fallback ?? '').trim();
    const source = entry?.source === 'own' ? 'own' : entry?.time ? 'inherited' : base ? 'clock' : 'none';
    let text = settleStoryTime(base);
    if (base && rounds > 0) {
        let minutes = Math.min(MAX_ADVANCE_MINUTES, rounds * step);
        const next = floorTimeline(rows, rows.length - 1).find(item => item.index > index && item.source === 'own');
        if (next) minutes = Math.min(minutes, roomBefore(readStoryTime(base), readStoryTime(next.time)));
        text = advanceTime(base, minutes);
    }
    return { text, source, base };
}
