// 关系行纯解析。计划中的「寄信：正文」复用 parseLetter，返回
// { hours, act: { kind: 'letter', letter: { text, enclosed? } } }。
// 每项计划只占一行；takeBond 不拆信，普通回信仍由信箱协议处理。
import { parseLetter } from './mail-format.js';

const MIN_HOURS = 1;
const MAX_HOURS = 30 * 24;
const digits = '零一二三四五六七八九';
const cut = (text, max) => [...text.trim()].slice(0, max).join('');

function hoursOf(raw, minimum = MIN_HOURS) {
    const value = raw.normalize('NFKC').replace(/\s+/g, '').replace(/两/g, '二');
    if (value === '半天') return 12;
    const match = /^(\d+(?:\.\d+)?|[零一二三四五六七八九十]{1,3})(小时|天|周)$/.exec(value);
    if (!match) return null;
    const [, count, unit] = match;
    let number = Number(count);
    if (!Number.isFinite(number)) {
        const ten = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(count);
        number = ten ? (ten[1] ? digits.indexOf(ten[1]) : 1) * 10 + (ten[2] ? digits.indexOf(ten[2]) : 0)
            : count.length === 1 ? digits.indexOf(count) : -1;
    }
    return number > 0 ? Math.min(MAX_HOURS, Math.max(minimum, number * { 小时: 1, 天: 24, 周: 168 }[unit])) : null;
}

function undecorate(line) {
    const source = line.trim().replace(/^(?:(?:[-+*•·]\s+|\d+[.)、．）]\s*)\s*)+/, '');
    const bracket = /^[\[［【]\s*([^\]］】]+)[\]］】]\s*(.*)$/.exec(source);
    if (!bracket) return source;
    const [, inside, suffix] = bracket;
    return suffix && !/^[:：]/.test(suffix) ? inside + '：' + suffix : inside + suffix;
}

// 保留每行的原文与行尾，只在判断协议时跳过思考段。
function linesOf(raw) {
    const lines = [...String(raw ?? '').matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)].filter(match => match[0]);
    const stack = [];
    let orphan = -1;
    const rows = lines.map(([original], index) => {
        const line = original.replace(/[\r\n]+$/, '');
        let hidden = stack.length > 0;
        for (const [, closing, tag] of line.matchAll(/[<＜]\s*([/／\\]?)\s*(think|thinking|preprint|ecot)(?=[\s>＞])[^<>＜＞]*[>＞]/gi)) {
            hidden = true;
            const name = tag.toLowerCase();
            if (!closing) stack.push(name);
            else if (stack.at(-1) === name) stack.pop();
            else if (!stack.length) orphan = index;
        }
        return { original, line, hidden };
    });
    return rows.map((row, index) => index <= orphan ? { ...row, hidden: true } : row);
}

function actionOf(line, awaiting = false) {
    const [, key, payload] = /^([^:：]+?)(?:\s*[:：]\s*(.*))?$/.exec(undecorate(line)) ?? [];
    const body = payload?.trim();
    switch (key?.trim()) {
        case '删除好友': return payload === undefined ? { kind: 'delete' } : null;
        case '拉黑': {
            if (payload === undefined) return null;
            const hours = body ? hoursOf(body, 0) : null;
            return { kind: 'block', hours: hours >= MIN_HOURS ? hours : null };
        }
        case '好友申请': {
            const lines = (body ?? '').split(/[｜|]/).map(part => cut(part, 120)).filter(Boolean).slice(0, 3);
            return payload === undefined || lines.length ? { kind: 'request', lines } : null;
        }
        case '来找你': {
            const [place, ...intent] = (body ?? '').split(/[｜|]/);
            const where = cut(place, 40);
            const what = cut(intent.join('｜'), 160);
            return where && what ? { kind: 'visit', place: where, intent: what } : null;
        }
        case '移出黑名单':
        case '加回好友': return payload === undefined ? { kind: 'restore' } : null;
        case '通过':
        case '不理':
            return awaiting && payload === undefined
                ? { kind: 'answer', verdict: key.trim() === '通过' ? 'accepted' : 'ignored', line: '' } : null;
        case '拒绝': return awaiting && body ? { kind: 'answer', verdict: 'declined', line: cut(body, 120) } : null;
        default: return null;
    }
}

export function takeBond(raw, { awaiting = false, kinds } = {}) {
    let act = null;
    const text = linesOf(raw).filter(({ line, hidden }) => {
        const next = hidden ? null : actionOf(line, awaiting);
        if (!next || (kinds && !kinds.includes(next.kind))) return true;
        act = next;
        return false;
    }).map(({ original }) => original).join('');
    return { text, act };
}

export function parseBondPlan(raw) {
    const plan = [];
    for (const { line, hidden } of linesOf(raw)) {
        if (hidden) continue;
        const match = /^(.+?)\s*后\s*(.+)$/.exec(undecorate(line));
        if (!match) continue;
        const hours = hoursOf(match[1]);
        if (hours === null) continue;
        const source = undecorate(match[2]);
        const chance = /^偶遇\s*[:：]\s*(.+)$/.exec(source);
        const act = chance ? actionOf('来找你：' + chance[1]) : actionOf(source);
        if (chance && act) act.encounter = true;
        if (act?.kind === 'request' || act?.kind === 'visit') plan.push({ hours, act });
        else {
            const body = /^寄信\s*[:：]\s*(.+)$/.exec(source)?.[1];
            const letter = body && parseLetter(body);
            if (letter) plan.push({ hours, act: { kind: 'letter', letter } });
        }
    }
    return plan.sort((a, b) => a.hours - b.hours).slice(0, 3);
}

export function storyBondNotes(text) {
    const out = [];
    if (!String(text ?? '').includes('手机关系')) return out; // 每次取状态都要看一遍全部正文，没有这个词就不拆行
    for (const { line, hidden } of linesOf(text)) {
        if (hidden) continue;
        const match = /^\s*<!--\s*手机关系\s*[｜|]\s*([^｜|<>]+?)\s*[｜|]\s*(拉黑|删除|恢复|申请(?:\s*[:：][^\r\n]*?)?)\s*-->\s*$/.exec(line);
        if (!match || !match[1].trim()) continue;
        const [, name, verb] = match;
        if (/^申请/.test(verb)) {
            const lines = verb.replace(/^申请\s*[:：]?\s*/, '').split(/[｜|]/).map(part => cut(part, 120)).filter(Boolean).slice(0, 3);
            out.push({ name: name.trim(), act: { kind: 'request', lines } });
            continue;
        }
        const act = verb === '拉黑' ? { kind: 'block', hours: null } : { kind: verb === '删除' ? 'delete' : 'restore' };
        out.push({ name: name.trim(), act });
    }
    return out;
}
