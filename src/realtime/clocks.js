// 三只钟与故事日历锚点：现实钟（发消息时机）、故事钟（正文时间）、手机展示（同世用故事日历日期 + 现实星期/时刻，防 2023 卡跳 2026）。
// 另含自定义纪念日倒数与同世见面时间锚构建。
import { relativeTime } from '../memory/relative-time.js';
import { DAY_MS, addDaysToDateStr, diffDateStrDays, pad2, parseDateStr } from './date-str.js';
import { deviceOffset } from './device-zone.js';
import { festivalsOn } from './festivals.js';

export const HOUR_MS = 3_600_000;
export { DAY_MS, addDaysToDateStr, diffDateStrDays };

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function periodOfHour(hour) {
    if (hour <= 4) return '深夜';
    if (hour <= 7) return '清晨';
    if (hour <= 11) return '上午';
    if (hour <= 13) return '中午';
    if (hour <= 17) return '下午';
    if (hour <= 19) return '傍晚';
    return '晚上';
}

/** 现实时刻拆成年月日时分。不传 offsetMinutes 就按设备自己的时区。 */
export function resolveZoneParts(nowMs, { offsetMinutes } = {}) {
    if (!Number.isFinite(nowMs)) throw new TypeError('无效时间戳');
    const offset = Number.isFinite(offsetMinutes) ? offsetMinutes : deviceOffset(nowMs);
    const d = new Date(nowMs + offset * 60_000);
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const hour = d.getUTCHours();
    const minute = d.getUTCMinutes();
    return {
        year, month, day, hour, minute,
        dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
        clock: `${pad2(hour)}:${pad2(minute)}`,
        weekday: WEEKDAYS[d.getUTCDay()],
        dayIndex: Math.floor(Date.UTC(year, month - 1, day) / DAY_MS),
        offsetMinutes: offset,
        period: periodOfHour(hour),
    };
}

export function extractStoryDate(text) {
    const m = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(String(text ?? ''));
    if (!m) return null;
    const [y, mo, d] = m.slice(1).map(Number);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return `${y}-${pad2(mo)}-${pad2(d)}`;
}

export function ensureCalendarAnchor(existing, { storyTime, now, offsetMinutes } = {}) {
    if (existing?.realDate && existing?.storyDate && parseDateStr(existing.realDate) != null && parseDateStr(existing.storyDate) != null) {
        return { realDate: existing.realDate, storyDate: existing.storyDate };
    }
    const storyDate = extractStoryDate(storyTime);
    if (!storyDate) return null;
    const realDate = resolveZoneParts(now, { offsetMinutes }).dateStr;
    return { realDate, storyDate };
}

export function computeStoryDate(anchor, now, { offsetMinutes } = {}) {
    if (!anchor?.realDate || !anchor?.storyDate) return null;
    const realNow = resolveZoneParts(now, { offsetMinutes }).dateStr;
    return addDaysToDateStr(anchor.storyDate, diffDateStrDays(realNow, anchor.realDate));
}

export function upcomingAnniversaries(list = [], refDateStr, windowDays = 7) {
    const refUtc = parseDateStr(refDateStr);
    if (refUtc == null) return [];
    const refYear = new Date(refUtc).getUTCFullYear();
    const out = [];
    for (const item of list ?? []) {
        if (!item?.date || !item?.title) continue;
        const full = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(item.date).trim());
        const short = /^(\d{1,2})-(\d{1,2})$/.exec(String(item.date).trim());
        const startYear = full ? Number(full[1]) : null;
        const mo = Number(full ? full[2] : short?.[1]);
        const d = Number(full ? full[3] : short?.[2]);
        if (!mo || !d || mo < 1 || mo > 12 || d < 1 || d > 31) continue;
        let targetUtc = Date.UTC(refYear, mo - 1, d);
        let targetYear = refYear;
        if (targetUtc < refUtc) {
            targetYear = refYear + 1;
            targetUtc = Date.UTC(targetYear, mo - 1, d);
        }
        const daysLeft = Math.round((targetUtc - refUtc) / DAY_MS);
        if (daysLeft <= windowDays) {
            const years = startYear != null ? Math.max(0, targetYear - startYear) : null;
            out.push({
                id: item.id,
                title: item.title,
                date: item.date,
                daysLeft,
                years,
                label: daysLeft === 0 ? '就是今天' : `还有 ${daysLeft} 天`,
            });
        }
    }
    return out.sort((a, b) => a.daysLeft - b.daysLeft);
}

/** 结合 dateStr + "HH:mm" 与偏移计算毫秒时间戳，供日程引擎排程使用。 */
export function parseClockOnDate(hhmm, dateStr, offsetMinutes) {
    const tm = /(\d{1,2})[:：](\d{2})/.exec(String(hhmm ?? ''));
    const baseUtc = parseDateStr(dateStr);
    if (!tm || baseUtc == null) return null;
    const h = Number(tm[1]), mi = Number(tm[2]);
    if (h > 23 || mi > 59) return null;
    return baseUtc + (h * 60 + mi - (offsetMinutes ?? deviceOffset(baseUtc))) * 60_000;
}

export function resolvePhoneClock({ worldMode = 'story_attached', calendarAnchor = null, storyTime = '', now = Date.now(), offsetMinutes } = {}) {
    const z = resolveZoneParts(now, { offsetMinutes });
    if (worldMode === 'story_attached') {
        const sm = /(\d{1,2})[:：](\d{2})/.exec(String(storyTime ?? ''));
        let storyHour = sm ? Number(sm[1]) : 0;
        // 「下午3:20」「晚上8:05」是 12 小时制口语，换成 24 小时（凌晨 / 上午 / 中午12 点不动）
        if (sm && storyHour < 12 && /(下午|傍晚|晚上|夜里|夜晚)\s*$/.test(String(storyTime).slice(0, sm.index))) storyHour += 12;
        const storyClock = sm ? `${pad2(storyHour)}:${sm[2]}` : z.clock;
        const storyDate = extractStoryDate(storyTime);
        return {
            worldMode,
            clock: storyClock,
            dateStr: storyDate ?? z.dateStr,
            displayDate: String(storyTime ?? '').trim() || `${z.month} 月 ${z.day} 日`,
            weekday: '',
            period: sm ? periodOfHour(storyHour) : z.period,
            festival: '',
            storyDate,
            realDate: z.dateStr,
            offsetMinutes: z.offsetMinutes,
            isStoryCalendar: false,
        };
    }

    let dateStr = z.dateStr;
    let isStoryCalendar = false;
    if (worldMode === 'co_world') {
        const mapped = computeStoryDate(calendarAnchor, now, { offsetMinutes: z.offsetMinutes }) ?? extractStoryDate(storyTime);
        if (mapped) { dateStr = mapped; isStoryCalendar = true; }
    }
    const [, mo, d] = dateStr.split('-').map(Number);
    return {
        worldMode,
        clock: z.clock,
        dateStr,
        displayDate: `${dateStr.slice(0, 4)} 年 ${mo} 月 ${d} 日`,
        weekday: z.weekday,
        period: z.period,
        festival: festivalsOn(dateStr).join('、'),
        storyDate: isStoryCalendar ? dateStr : null,
        realDate: z.dateStr,
        offsetMinutes: z.offsetMinutes,
        isStoryCalendar,
    };
}

export function buildMeetTimeAnchorLine({ worldMode, anchor, lastMeetAt = null, now = Date.now(), offsetMinutes, weatherSummary = '' } = {}) {
    if (worldMode !== 'co_world' || anchor !== 'real_now') return '';
    const z = resolveZoneParts(now, { offsetMinutes });
    const parts = [];
    if (Number.isFinite(lastMeetAt) && lastMeetAt > 0 && lastMeetAt < now) {
        const span = relativeTime(lastMeetAt, now, { offsetMinutes: z.offsetMinutes });
        parts.push(`按现实此刻重逢（距上次见面约：${span.replace(/前$/, '')}）`);
    } else {
        parts.push('按现实此刻见面');
    }
    parts.push(`${z.weekday}${z.period} ${z.clock}`);
    if (weatherSummary) parts.push(weatherSummary);
    return parts.join('，');
}
