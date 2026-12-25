// 今天是哪个节气的第几天。纯函数。
import { DAY_MS, addDaysToDateStr } from './date-str.js';

const TERMS = ['春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至', '小暑', '大暑', '立秋', '处暑', '白露',
    '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至', '小寒', '大寒', '立春', '雨水', '惊蛰'];
const rad = Math.PI / 180;

/** 太阳视黄经（度），误差约百分之一度，够定到哪一天。 */
function sunLongitude(ms) {
    const t = (ms / DAY_MS + 2440587.5 + 69 / 86400 - 2451545) / 36525;
    const m = (357.52911 + 35999.05029 * t) * rad, node = (125.04 - 1934.136 * t) * rad;
    const center = (1.914602 - 0.004817 * t) * Math.sin(m) + 0.019993 * Math.sin(2 * m) + 0.000289 * Math.sin(3 * m);
    const deg = 280.46646 + 36000.76983 * t + center - 0.00569 - 0.00478 * Math.sin(node);
    return ((deg % 360) + 360) % 360;
}
/** 那一天（按北京时间的零点分日）结束时，太阳走到第几个节气。 */
const termAt = dateStr => Math.floor(sunLongitude(Date.parse(dateStr + 'T00:00:00+08:00') + DAY_MS - 1) / 15);

/** { name, day }：day 从 1 数起，1 就是交节那天。 */
export function solarTerm(dateStr) {
    const now = termAt(dateStr);
    let day = 1;
    while (day < 17 && termAt(addDaysToDateStr(dateStr, -day)) === now) day++;
    return { name: TERMS[now], day };
}
