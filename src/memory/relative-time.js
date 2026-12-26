// 相对时间现算：存档只存精确时间，发给模型前才算「多久之前 / 还有多久」，防小模型自己算错。
// 剧情附属模式：手机时间锁在正文时间，模糊时间（「傍晚」「次日清晨」）照写原文，不瞎猜。

import { deviceOffset } from '../realtime/device-zone.js';

const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const STORY_OFFSET_MIN = 480; // 只给故事时间当统一刻度，和现实时区无关

const dayIndex = (ms, offsetMin) => Math.floor((ms + offsetMin * MIN) / DAY);

/** then / now 均为毫秒时间戳。返回「刚刚 / 12 分钟前 / 约 16 小时前 / 约 3 天前 / 今天，还有 5 小时 / 明天，还有 22 小时 / 还有 4 天」。 */
export function relativeTime(then, now, { offsetMinutes = deviceOffset(now) } = {}) {
    if (!Number.isFinite(then) || !Number.isFinite(now)) return '';
    const diff = then - now;
    const abs = Math.abs(diff);
    if (diff <= 0) {
        if (abs < MIN) return '刚刚';
        if (abs < HOUR) return `${Math.floor(abs / MIN)} 分钟前`;
        if (abs < DAY) return `约 ${Math.max(1, Math.round(abs / HOUR))} 小时前`;
        const days = Math.floor(abs / DAY);
        if (days < 60) return `约 ${days} 天前`;
        return `约 ${Math.floor(days / 30)} 个月前`;
    }
    if (abs < MIN) return '马上';
    if (abs < HOUR) return `还有 ${Math.ceil(abs / MIN)} 分钟`;
    const hours = Math.max(1, Math.round(abs / HOUR));
    const delta = dayIndex(then, offsetMinutes) - dayIndex(now, offsetMinutes);
    if (abs < DAY * 3) {
        const label = delta <= 0 ? '今天' : delta === 1 ? '明天' : '后天';
        return `${label}，还有 ${hours} 小时`;
    }
    return `还有 ${Math.round(abs / DAY)} 天`;
}

/** 「HH:mm」按设备时区输出，供 displayTime 使用。 */
export function clockText(ms, offsetMinutes = deviceOffset(ms)) {
    const d = new Date(ms + offsetMinutes * MIN);
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

const PRECISE = /^\s*(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})[日号]?[ T]*(\d{1,2})[:：时](\d{2})\s*$/;
/** 故事时间能精确解析（YYYY-MM-DD HH:mm）就返回毫秒，否则 null（= 模糊时间，照写原文）。故事时间按 offsetMinutes 视为同一时区。 */
export function parseStoryTime(text, offsetMinutes = STORY_OFFSET_MIN) {
    const m = PRECISE.exec(String(text ?? ''));
    if (!m) return null;
    const [y, mo, d, h, mi] = m.slice(1).map(Number);
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
    return Date.UTC(y, mo - 1, d, h, mi) - offsetMinutes * MIN;
}

/**
 * 给一条带时间的东西配上提示词里的时间标签。
 * item: { ts?: 毫秒精确时间, storyTime?: 正文时间原文 }
 * ctx : { mode, now, storyNowText?, offsetMinutes }
 * - 非剧情附属：有 ts 就现算相对时间。
 * - 剧情附属：storyTime 与 storyNowText 都能精确解析 -> 在故事时钟上现算；否则 storyTime 原文照写；都没有则空。
 */
export function timeLabel(item, ctx) {
    const offsetMinutes = ctx.offsetMinutes ?? deviceOffset(ctx.now ?? Date.now());
    if (ctx.mode !== 'story_attached') return item.ts == null ? '' : relativeTime(item.ts, ctx.now, { offsetMinutes });
    const text = item.storyTime ?? '';
    if (!text) return '';
    const at = parseStoryTime(text, offsetMinutes);
    const now = ctx.storyNowText ? parseStoryTime(ctx.storyNowText, offsetMinutes) : null;
    return at != null && now != null ? relativeTime(at, now, { offsetMinutes }) : text;
}
