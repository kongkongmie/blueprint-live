// 认正文里写的时间：单个时刻、一段（12:24-12:36）、跨午夜、写了两个日期。钟、日期行、顺延都从这里取。
// 一段时间以结束时刻为「现在」；没写时刻的（傍晚、次日清晨）不猜。
import { DAY_MS, pad2 } from './date-str.js';

const CLOCK = /(\d{1,2})[:：](\d{2})(?:[:：]\d{2}(?!\d))?/g;
const PM = /(?:下午|傍晚|晚上|夜里|夜晚|晚间)\s*$/;
const HALF_DAY = /(?:下午|傍晚|晚上|夜里|夜晚|晚间|凌晨|清晨|早晨|早上|上午|中午|深夜|半夜)\s*$/;
const NEXT_DAY = /次日|翌日|第二天|隔天/;
const LINK = '\\-‐–—−－~～〜→至到';
const ORNAMENT = /[☆★✦✧✩✪✫✬✭✮✯⭐🌟◆◇❖✿❀♡♥❤\uFE0F]+/gu;
const WEEKDAY = /(星期|周|礼拜)([一二三四五六日天])/;
// 依次是：年月日；几月几日；连接号后面省写的「07.05」「5日」
const DATES = new RegExp([
    '(\\d{4})\\s*[-/.年]\\s*(\\d{1,2})\\s*[-/.月]\\s*(\\d{1,2})(?:\\s*[日号])?',
    '(\\d{1,2})\\s*月\\s*(\\d{1,2})(?:\\s*[日号])?',
    `(?<=[${LINK}]\\s*)(\\d{1,2})[-/.](\\d{1,2})(?![\\d:：])`,
    `(?<=[${LINK}]\\s*)(\\d{1,2})\\s*[日号]`,
].join('|'), 'g');
const PLAIN_YEAR = 2027; // 没写年份时只拿来进位，按平年算

const utc = ({ year, month, day }) => new Date(0).setUTCFullYear(year ?? PLAIN_YEAR, month - 1, day);

/** 文字里的日期，后一个省写的年月沿用前一个。 */
function datesIn(text) {
    const out = [];
    for (const m of text.matchAll(DATES)) {
        const last = out.at(-1);
        const month = Number(m[2] ?? m[4] ?? m[6] ?? last?.month), day = Number(m[3] ?? m[5] ?? m[7] ?? m[8]);
        if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) continue;
        const date = { index: m.index, text: m[0], year: m[1] ? Number(m[1]) : last?.year, month, day };
        if (last && !m[1] && utc(date) < utc(last)) {
            if (m[8]) date.month = month % 12 + 1;
            if (date.year != null && utc(date) < utc(last)) date.year++;
        }
        out.push(date);
    }
    return out;
}

/** 照原来的写法（分隔号、补不补零）换上新的年月日。 */
function rewrite(token, date) {
    const parts = token.match(/\d+/g), short = parts.slice(-2);
    const pad = short.some(n => n[0] === '0') || (!token.includes('月') && short.every(n => n.length === 2));
    const values = [date.year, date.month, date.day].slice(-parts.length);
    return token.replace(/\d+/g, n => { const value = values.shift(); return n.length === 4 ? String(value).padStart(4, '0') : pad ? pad2(value) : String(value); });
}

const EDGE = `[\\s.．。·・,，、;；:：|｜/${LINK.replace(/[至到]/g, '')}]+`;
const EDGES = new RegExp(`^${EDGE}|${EDGE}$`, 'g');
function tidy(text) {
    return text.replace(ORNAMENT, ' ').replace(/([\d日号])\s*[-.．。·・,，、/]\s*(?=星期|周[一二三四五六日天]|礼拜)/g, '$1 ')
        .replace(/\s+/g, ' ').replace(EDGES, '').replace(/(\d)T$/, '$1');
}
const join = (...parts) => parts.map(tidy).filter(Boolean).join(' ').replace(/[（(［[【]\s*[)）\]］】]/g, '').replace(/\s+/g, ' ').trim();

/** 两个时刻中间只有连接号，外加日期、星期、「次日」这类字，才算一段。 */
function links(between) {
    const rest = between.replace(DATES, '').replace(WEEKDAY, '').replace(NEXT_DAY, '').replace(HALF_DAY, '')
        .replace(ORNAMENT, '').replace(/[\s.．。·,，、()（）[\]【】]/g, '');
    return new RegExp(`^[${LINK}]+$`).test(rest);
}

function clocksIn(text) {
    return [...text.matchAll(CLOCK)].map(m => {
        const raw = Number(m[1]), minute = Number(m[2]), pm = PM.test(text.slice(0, m.index)) && raw < 12;
        const hour = pm ? raw + 12 : raw;
        return { index: m.index, length: m[0].length, digits: m[1], raw, pm, hour, minute, total: hour * 60 + minute };
    }).filter(c => c.hour <= 23 && c.minute <= 59);
}

const DAY = 1440;
/** 结束时刻没写上下午时跟着开头走：下午3:05-3:20、上午11:50-1:10、晚上11:50-12:10。 */
function endOf(text, start, end, between) {
    const own = HALF_DAY.exec(between)?.[0].trim();
    if (own) return /凌晨|半夜|深夜/.test(own) && end.raw === 12 ? end.minute : end.total;
    const spoken = HALF_DAY.test(text.slice(0, start.index)) && start.raw <= 12 && end.raw <= 12
        && (end.digits[0] !== '0' || (start.pm && start.digits[0] === '0'));
    if (!spoken) return end.total;
    const early = end.raw % 12 * 60 + end.minute;
    const after = total => (total - start.total + DAY) % DAY;
    return after(early) <= after(early + DAY / 2) ? early : early + DAY / 2;
}

/** 去掉时刻、只剩日子的文字；一段时间跨了天，日期和星期跟着换成结束那天。 */
function spanDay(text, start, last, between, crosses) {
    let head = text.slice(0, start.index).replace(HALF_DAY, ''), tail = text.slice(last.index + last.length);
    const upTo = datesIn(text.slice(0, last.index));
    const inHead = upTo.filter(d => d.index < start.index), inGap = upTo.filter(d => d.index >= start.index);
    if (!inGap.length && inHead.length > 1) {
        const from = inHead[0], end = inHead.at(-1);
        return { end, label: join(head.slice(0, from.index) + rewrite(from.text, end) + head.slice(end.index + end.text.length), tail) };
    }
    const inTail = !upTo.length;
    const from = inHead.at(-1) ?? (inTail ? datesIn(tail)[0] : null);
    let end = inGap.at(-1) ?? from;
    if (!from && end) return { end, label: join(text.slice(end.index, last.index).replace(HALF_DAY, ''), tail) };
    if (!inGap.length && from && crosses) {
        const next = new Date(utc(from) + DAY_MS);
        end = { year: from.year == null ? undefined : next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
    }
    const shift = from ? Math.round((utc(end) - utc(from)) / DAY_MS) : crosses ? 1 : 0;
    if (!shift) return { end, label: join(head, tail) };
    const written = WEEKDAY.exec(between)?.[2];
    const turn = part => {
        const dated = from && part.slice(from.index, from.index + from.text.length) === from.text
            ? part.slice(0, from.index) + rewrite(from.text, end) + part.slice(from.index + from.text.length) : part;
        return dated.replace(WEEKDAY, (all, name, day) => name + (written ?? '日一二三四五六'[(('日一二三四五六'.indexOf(day === '天' ? '日' : day) + shift) % 7 + 7) % 7]));
    };
    const weekdayInHead = WEEKDAY.test(head);
    if (inTail && !weekdayInHead) tail = turn(tail);
    else { head = turn(head); if (!weekdayInHead) tail = tail.replace(WEEKDAY, all => turn(all)); }
    // 「七月四日」「第三天」没法进位，补一个「次日」
    const stuck = !from && !weekdayInHead && !WEEKDAY.test(tail) && /\d|[一二三四五六七八九十]\s*[日号天]|初[一二三四五六七八九十]|廿/.test(head);
    return { end, label: join(head, stuck ? '次日' : '', tail) };
}

const isoOf = d => (d?.year == null ? null : `${d.year}-${pad2(d.month)}-${pad2(d.day)}`);

/**
 * start / end：{ hour, minute, total }，没写时刻为 null，单个时刻两者相同；span：写的是一段。
 * date：结束那天「YYYY-MM-DD」，没写年份为 null；label：去掉时刻和装饰后的日期文字；at：时刻在原文里的位置。
 */
export function readStoryTime(value) {
    const text = String(value ?? '').trim();
    const clocks = clocksIn(text), first = clocks[0];
    let last = first, between = '';
    for (const next of clocks.slice(1)) {
        const gap = text.slice(last.index + last.length, next.index);
        if (!links(gap)) break;
        last = next; between = gap;
    }
    if (!first || last === first) {
        const label = first ? join(`${text.slice(0, first.index)} ${text.slice(first.index + first.length)}`) : tidy(text);
        return { text, start: first ?? null, end: first ?? null, span: false, date: isoOf(datesIn(text).find(d => d.year != null)), label };
    }
    const total = endOf(text, first, last, between);
    const { end: day, label } = spanDay(text, first, last, between, total < first.total || NEXT_DAY.test(between));
    return { text, start: first, end: { hour: Math.floor(total / 60), minute: total % 60, total }, span: true, date: isoOf(day), label };
}

export const clockOf = time => `${pad2(time.hour)}:${pad2(time.minute)}`;

/** 一段时间收成结束那一刻（「2026.07.04 星期六 12:36」）；别的写法原样返回。 */
export function settleStoryTime(value) {
    const time = readStoryTime(value);
    return time.span ? `${time.label} ${clockOf(time.end)}`.trim() : String(value ?? '');
}
