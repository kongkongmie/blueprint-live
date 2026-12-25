// 日历上的事：今天是哪个节气的第几天；约定里写的「周六」「明晚」「12 月 28 日」究竟是哪一天。纯函数。
import { addDaysToDateStr } from './date-str.js';
import { festivalIn } from './festivals.js';
import { solarTerm } from './solar-terms.js';

export { solarTerm };

const DIGITS = '零一二三四五六七八九';
export function numeral(n) {
    if (n < 10) return DIGITS[n];
    return (n < 20 ? '' : DIGITS[Math.floor(n / 10)]) + '十' + (n % 10 ? DIGITS[n % 10] : '');
}
function toNumber(text) {
    const [tens, ones] = text.replace(/两/g, '二').split('十');
    if (ones === undefined) return DIGITS.indexOf(tens);
    return (tens ? DIGITS.indexOf(tens) : 1) * 10 + (ones ? DIGITS.indexOf(ones) : 0);
}

const pad = n => String(n).padStart(2, '0');
function realDate(year, month, day) {
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? `${date.getUTCFullYear()}-${pad(month)}-${pad(day)}` : null;
}

/**
 * 约定的时间说的是哪一天。said = 说定那天 { date, weekday:0–6 }，today 只给「每天 / 每周」用。
 * 返回 { date, rest }，rest 是去掉日子之后剩下的钟点；看不出是哪天就返回 null。
 */
export function agreementDay(whenText, said, today = said) {
    const text = String(whenText ?? '').replace(/\s+/g, ' ').trim()
        .replace(/[一二两三四五六七八九十]+(?=\s*(?:个?月|日|号|天))/g, toNumber);
    if (!text) return null;
    const { date, weekday } = text.includes('每') ? today : said;
    const [year, month, day] = date.split('-').map(Number);
    const plus = n => addDaysToDateStr(date, n);
    // 没写年份：离说定那天太早，就是说明年的
    const yearly = (m, d) => { const same = realDate(year, m, d); return same && same < plus(-180) ? realDate(year + 1, m, d) : same; };
    const nextWeekday = ([, lead = '', name]) => {
        const today = (weekday + 6) % 7, target = name === '末' ? 5 : '一二三四五六日'.indexOf(name.replace('天', '日'));
        if (lead) return plus(target - today + (lead.match(/下/g)?.length ?? 0) * 7);
        if (name === '末' && today === 6) return date;
        return plus((target - today + 7) % 7);
    };
    const rules = [
        [/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日号]?/, m => realDate(+m[1], +m[2], +m[3])],
        [/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/, m => yearly(+m[1], +m[2])],
        [/(?<![\d:：.])(\d{1,2})[-/](\d{1,2})(?![\d:：]|\s*点)/, m => yearly(+m[1], +m[2])],
        [/每[天晚早]/, () => date],
        [/每?(下下|下|这|本)?个?(?:周|星期|礼拜)([一二三四五六日天末])/, nextWeekday],
        [/大后天/, () => plus(3)], [/后天/, () => plus(2)], [/明(?:天|日|(?=[晚早]))/, () => plus(1)], [/今(?:天|日|(?=[晚早夜]))/, () => date],
        [/过?(\d{1,2})\s*天(?:之|以)?后?/, m => plus(+m[1])],
        [{ exec: said => { const hit = festivalIn(said, date); return hit && Object.assign([hit.text], { index: hit.index, date: hit.date }); } }, m => m.date],
        [/(?<!\d)(\d{1,2})\s*[日号]/, m => realDate(year, month, +m[1]) >= date ? realDate(year, month, +m[1]) : realDate(year + (month === 12), month % 12 + 1, +m[1])],
        [/^(?=.*(?:\d[:：]\d{2}|点|早|晚|夜|午|凌晨|待会|一会))/, () => date],
    ];
    for (const [pattern, resolve] of rules) {
        const found = pattern.exec(text);
        if (!found) continue;
        const at = resolve(found);
        if (!at) return null;
        const rest = (text.slice(0, found.index) + ' ' + text.slice(found.index + found[0].length)).replace(/[（(]\s*[)）]/g, '')
            .replace(/\s+/g, ' ').replace(/^[\s,，、的·]+|[\s,，、·]+$/g, '').replace(/^晚(?!上|饭)/, '晚上').replace(/^早(?!上|饭|餐)/, '早上').replace(/^夜(?=\d)/, '夜里');
        return { date: at, rest };
    }
    return null;
}
