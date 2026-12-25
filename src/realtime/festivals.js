// 中西方节日，全在本机算，不联网：公历固定的、「第几个星期几」的、农历的，以及清明、冬至、复活节。
// 农历用浏览器自带的历法；太旧的环境没有就只少农历那几个。小年南北不同天，没收。
import { solarTerm } from './solar-terms.js';
import { addDaysToDateStr } from './date-str.js';

const SOLAR = {
    '01-01': '元旦', '02-14': '情人节', '03-08': '妇女节', '03-14': '白色情人节', '04-01': '愚人节', '05-01': '劳动节', '05-04': '青年节', '06-01': '儿童节',
    '09-10': '教师节', '10-01': '国庆节', '10-31': '万圣夜', '11-01': '万圣节', '12-24': '平安夜', '12-25': '圣诞节', '12-31': '跨年夜',
};
const LUNAR = { '1-1': '春节', '1-15': '元宵节', '2-2': '龙抬头', '5-5': '端午节', '7-7': '七夕', '7-15': '中元节', '8-15': '中秋节', '9-9': '重阳节', '12-8': '腊八节' };
const NTH = { '5-2-0': '母亲节', '6-3-0': '父亲节', '11-4-4': '感恩节' }; // 月-第几个-星期几
const TERM = { 清明: '清明节', 冬至: '冬至' };

// 口头说法 → 节日。省掉「节」字容易认错的（春、母亲、教师……）必须带「节」。
const SHORT = ['国庆', '圣诞', '中秋', '端午', '元宵', '重阳', '感恩', '清明', '腊八', '万圣'];
const SAID = { 除夕: '(?:大年|年)三十|年夜', 春节: '大年初一', 跨年夜: '跨年' };
const names = [...Object.values(SOLAR), ...Object.values(LUNAR), ...Object.values(NTH), ...Object.values(TERM), '除夕', '复活节'].sort((a, b) => b.length - a.length);
const PATTERNS = names.map(name => {
    const short = name.endsWith('节') && SHORT.includes(name.slice(0, -1));
    return [name, new RegExp([short ? name + '?' : name, SAID[name]].filter(Boolean).join('|'))];
});

let format; // null = 这个环境没有农历
/** 「月-日」；闰月不过节，返回空。 */
function lunarOf(dateStr) {
    if (format === undefined) {
        try {
            format = new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric', timeZone: 'UTC' });
            if (format.resolvedOptions().calendar !== 'chinese') format = null;
        } catch { format = null; }
    }
    if (!format) return '';
    const parts = Object.fromEntries(format.formatToParts(new Date(dateStr + 'T00:00:00Z')).map(part => [part.type, part.value]));
    return /^\d+$/.test(parts.month) ? `${parts.month}-${parts.day}` : '';
}

function easter(year) {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7;
    const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
    return `${Math.floor(n / 31)}-${n % 31 + 1}`;
}

const cache = new Map();
/** 这一天的节日，可能不止一个；没有就是空数组。 */
export function festivalsOn(dateStr) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return [];
    if (cache.has(dateStr)) return cache.get(dateStr);
    const [year, month, day] = dateStr.split('-').map(Number), weekday = new Date(dateStr + 'T00:00:00Z').getUTCDay();
    const found = [];
    if (lunarOf(addDaysToDateStr(dateStr, 1)) === '1-1') found.push('除夕');
    found.push(LUNAR[lunarOf(dateStr)], SOLAR[dateStr.slice(5)], NTH[`${month}-${Math.ceil(day / 7)}-${weekday}`]);
    if (month === 4 || month === 12) { const term = solarTerm(dateStr); if (term.day === 1) found.push(TERM[term.name]); }
    if ((month === 3 || month === 4) && easter(year) === `${month}-${day}`) found.push('复活节');
    const list = found.filter(Boolean);
    if (cache.size > 800) cache.clear();
    cache.set(dateStr, list);
    return list;
}

/** 话里提到的节日：{ index, text, date }，date 是从 from 那天数起最近的一次；没提到返回 null。 */
export function festivalIn(text, from) {
    for (const [name, pattern] of PATTERNS) {
        const found = pattern.exec(text);
        if (!found) continue;
        for (let n = 0; n < 400; n++) {
            const date = addDaysToDateStr(from, n);
            if (festivalsOn(date).includes(name)) return { index: found.index, text: found[0], date };
        }
        return null;
    }
    return null;
}
