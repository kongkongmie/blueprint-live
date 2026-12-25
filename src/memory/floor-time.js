// 同层剧情时间：每个正文楼取本层摘要（<meow_FM>）的 time 字段，缺了沿用上一层，再缺用故事时钟。
// 手机消息时间戳、三只钟、剧情天气都读这里；同一层里手机多聊几轮只顺延几分钟，绝不越过本层。
import { parseMeowFM } from './context-reader.js';

export const STEP_MINUTES = 3;
export const MAX_ADVANCE_MINUTES = 15;
const CLOCK = /(\d{1,2})[:：](\d{2})/;
const PM_WORD = /(下午|傍晚|晚上|夜里|夜晚|晚间)\s*$/;

const isStoryRow = row => row && !row.is_user && !row.is_system && row.extra?.type !== 'narrator';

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

function toMinutes(text) {
    const m = CLOCK.exec(text);
    if (!m) return null;
    let hour = Number(m[1]);
    const minute = Number(m[2]);
    const pm = PM_WORD.test(text.slice(0, m.index));
    if (pm && hour < 12) hour += 12;
    if (hour > 23 || minute > 59) return null;
    return { match: m, hour, minute, pm, total: hour * 60 + minute };
}

/** 在时间原文里把 HH:mm 顺延 minutes 分钟（最多到当天 23:59，不跨日）。模糊时间原样返回。 */
export function advanceTime(text, minutes) {
    const source = String(text ?? '');
    const parsed = toMinutes(source);
    if (!parsed || !(minutes > 0)) return source;
    const total = Math.min(23 * 60 + 59, parsed.total + Math.trunc(minutes));
    if (total === parsed.total) return source;
    const hour = Math.floor(total / 60);
    const minute = total % 60;
    const shown = parsed.pm && Number(parsed.match[1]) < 12 && hour > 12 ? hour - 12 : hour;
    const width = parsed.match[1].length === 2 ? 2 : 1;
    const hh = String(shown).padStart(width, '0');
    const replaced = `${hh}${source.slice(parsed.match.index + parsed.match[1].length, parsed.match.index + parsed.match[1].length + 1)}${String(minute).padStart(2, '0')}`;
    return source.slice(0, parsed.match.index) + replaced + source.slice(parsed.match.index + parsed.match[0].length);
}

/**
 * 指定楼的剧情时间。rounds = 本层手机已聊的轮数（0 = 本层原时间）。
 * 顺延不超过 MAX_ADVANCE_MINUTES，也不越过下一个正文楼自带的时间（历史楼回看时）。
 */
export function resolveFloorTime(rows, index, { rounds = 0, fallback = '', step = STEP_MINUTES } = {}) {
    const line = floorTimeline(rows, index);
    const entry = line.find(item => item.index === index);
    const base = entry?.time || String(fallback ?? '').trim();
    const source = entry?.source === 'own' ? 'own' : entry?.time ? 'inherited' : base ? 'clock' : 'none';
    let text = base;
    if (base && rounds > 0) {
        let minutes = Math.min(MAX_ADVANCE_MINUTES, rounds * step);
        const next = floorTimeline(rows, rows.length - 1).find(item => item.index > index && item.source === 'own');
        const own = toMinutes(base);
        const after = next && toMinutes(next.time);
        if (own && after && after.total > own.total) minutes = Math.min(minutes, Math.max(0, after.total - own.total - 1));
        text = advanceTime(base, minutes);
    }
    return { text, source, base };
}
