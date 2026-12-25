export const MEOW_FM_KEYS = ['serial', 'time', 'scene', 'plot', 'anchor', 'echo', 'seeds', 'enigma', 'koan'];

// arc / cast / nsfw 只在这里当字段边界认，不进 MEOW_FM_KEYS。
const FIELD_LINE = new RegExp(`^[ \\t]*(${[...MEOW_FM_KEYS, 'arc', 'cast', 'nsfw'].join('|')})[ \\t]*[:：]`, 'i');
// phone 要排在这些段之前：预设发送旧楼时会把它们整段删掉。
const TAIL_FIELDS = new Set(['seeds', 'enigma', 'koan', 'arc']);
const PHONE_LINE = /^[ \t]*(phone[ \t]*[:：][ \t]*)([^\r\n]*)/i;
const TAGS = /<!--[\s\S]*?(?:-->|(?![\s\S]))|^[ \t]*(`{3,}|~{3,})[^\r\n]*(?:\r\n|\n|\r)[\s\S]*?(?:^[ \t]*\1[ \t]*(?=\r?$)|(?![\s\S]))|<(\/?)(meow_FM|think|thinking|Preprint|ECoT)(?=[\s/>])([^<>]*)>/gim;

function findBlock(mes) {
    let start = null;
    let block = null;
    const thoughts = [];
    for (const token of mes.matchAll(TAGS)) {
        const [tag, , closing, rawName, suffix] = token;
        if (!rawName) {
            if (start != null) return { reason: 'unsafe-summary' };
            continue;
        }
        const name = rawName.toLowerCase();
        if (name !== 'meow_fm') {
            if (start != null || /\/\s*$/.test(suffix)) return { reason: 'unsafe-summary' };
            if (!closing) thoughts.push(name);
            else if (thoughts.pop() !== name) return { reason: 'unsafe-summary' };
            continue;
        }
        if (thoughts.length) continue;
        if (suffix.trim()) return { reason: 'unsafe-summary' };
        if (!closing) {
            if (start != null || block) return { reason: 'ambiguous-summary' };
            start = token.index + tag.length;
        } else {
            if (start == null) return { reason: 'unsafe-summary' };
            block = { start, end: token.index };
            start = null;
        }
    }
    if (thoughts.length || start != null) return { reason: 'unsafe-summary' };
    return block ?? { reason: 'missing-summary' };
}

function locatePhone(mes) {
    if (typeof mes !== 'string') return { reason: 'invalid-message' };
    const block = findBlock(mes);
    if (block.reason) return block;
    const content = mes.slice(block.start, block.end);
    const openLineBreak = /^[ \t]*(\r\n|\n|\r)/.exec(content);
    if (!openLineBreak) return { reason: 'unsafe-summary' };

    let hasField = false;
    let headAt = -1; // 最后一个 serial / plot 行
    const tails = [];
    let phone = null;
    let afterPhone = false;
    const lines = content.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g);
    for (const line of lines) {
        const [raw, text, lineBreak] = line;
        const field = FIELD_LINE.exec(text);
        const match = PHONE_LINE.exec(text);
        if (field) {
            const name = field[1].toLowerCase();
            const at = block.start + line.index;
            hasField = true;
            if (name === 'serial' || name === 'plot') headAt = at;
            else if (TAIL_FIELDS.has(name)) tails.push(at);
            afterPhone = false;
        }
        if (match) {
            if (phone) return { reason: 'ambiguous-phone' };
            const start = block.start + line.index;
            // 没有换行 = phone 紧挨闭合标签；撤掉时连它前面的换行一起撤。
            phone = {
                start, end: start + text.length, next: start + raw.length, inline: !lineBreak,
                valueStart: start + match[0].length - match[2].length,
                value: match[2].trim(),
            };
            afterPhone = true;
        } else if (afterPhone && text.trim()) {
            return { reason: 'unsafe-phone' };
        }
    }
    if (!hasField) return { reason: 'unsafe-summary' };

    // 第一个排在 serial / plot 之后的尾段之前；没有就放块尾。绝不放到 serial 前。
    let insertAt = tails.find(at => at > headAt);
    let inline = false;
    if (insertAt == null) {
        const lastLine = Math.max(content.lastIndexOf('\n'), content.lastIndexOf('\r')) + 1;
        inline = !!content.slice(lastLine).trim(); // 闭合标签与末行同行
        insertAt = inline ? block.end : block.start + lastLine;
    }
    return { block, phone, insertAt, inline, newline: openLineBreak[1] };
}

/** 撤掉 phone 行，返回剩下的文本和原来的插入点。 */
function withoutPhone(mes, phone) {
    let from = phone.start;
    if (phone.inline) from -= mes.slice(from - 2, from) === '\r\n' ? 2 : 1;
    return { mes: mes.slice(0, from) + mes.slice(phone.next), at: from };
}

function insertLine(mes, { insertAt, inline, newline }, line) {
    return mes.slice(0, insertAt) + (inline ? newline + line : line + newline) + mes.slice(insertAt);
}

/** 把已有的 phone 行（内容换成 line）放到正确位置；本来就对则原地替换。 */
function placePhone(mes, phone, line) {
    const stripped = withoutPhone(mes, phone);
    const target = locatePhone(stripped.mes);
    if (target.reason) return mes;
    if (stripped.at === target.insertAt && phone.inline === target.inline) {
        return mes.slice(0, phone.start) + line + mes.slice(phone.end);
    }
    return insertLine(stripped.mes, target, line);
}

/** 只挪位置，行内容一个字节不改；认不准就原样返回。 */
export function relocateFloorPhone(mes) {
    if (typeof mes !== 'string' || !/\bphone[ \t]*[:：]/i.test(mes)) return mes;
    const { phone } = locatePhone(mes);
    return phone ? placePhone(mes, phone, mes.slice(phone.start, phone.end)) : mes;
}

export function readFloorPhone(mes) {
    return locatePhone(mes).phone?.value ?? null;
}

export function readFloorPhoneSummary(mes) {
    if (typeof mes !== 'string' || !/\bphone[ \t]*[:：]/i.test(mes)) return null;
    const { block, phone } = locatePhone(mes);
    if (!phone) return null;
    return {
        value: phone.value,
        fields: mes.slice(block.start, phone.start) + mes.slice(phone.next, block.end),
    };
}

export function patchFloorPhone(mes, phone) {
    const location = locatePhone(mes);
    const reject = reason => ({ ok: false, changed: false, mes, reason });
    if (location.reason) return reject(location.reason);
    if (phone != null && typeof phone !== 'string') return reject('invalid-phone');
    const value = (phone ?? '').replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, ' ')
        .replaceAll('<', '＜').replaceAll('>', '＞').replaceAll('{{', '｛｛').replaceAll('}}', '｝｝').trim();

    const existing = location.phone;
    let patched = mes;
    if (existing) {
        if (!value) patched = withoutPhone(mes, existing).mes;
        else {
            const line = value === existing.value ? mes.slice(existing.start, existing.end)
                : mes.slice(existing.start, existing.valueStart) + value;
            patched = placePhone(mes, existing, line);
        }
    } else if (value) {
        patched = insertLine(mes, location, `phone：${value}`);
    }
    return { ok: true, changed: patched !== mes, mes: patched };
}

export function rawFloorSummary(mes) {
    const { block } = locatePhone(mes);
    return block ? mes.slice(block.start, block.end) : null;
}

export function restoreFloorSummary(mes, original) {
    const current = locatePhone(mes);
    if (!current.block || typeof original !== 'string') return null;
    const wrapped = '<meow_FM>' + original + '</meow_FM>';
    const baseline = locatePhone(wrapped);
    if (!baseline.block) return null;
    const withoutCurrent = patchFloorPhone(mes, null).mes;
    const withoutBaseline = patchFloorPhone(wrapped, null).mes.slice('<meow_FM>'.length, -'</meow_FM>'.length);
    if (withoutCurrent === mes.slice(0, current.block.start) + withoutBaseline + mes.slice(current.block.end)) {
        return mes.slice(0, current.block.start) + original + mes.slice(current.block.end);
    }
    const line = baseline.phone ? wrapped.slice(baseline.phone.start, baseline.phone.end) : '';
    if (!line) return current.phone ? withoutPhone(mes, current.phone).mes : mes;
    // 正文其他字段手改过：原行仍回到它原来紧挨着的那个字段前面。
    const rest = current.phone ? withoutPhone(mes, current.phone).mes : mes;
    const follower = FIELD_LINE.exec(wrapped.slice(baseline.phone.next))?.[1];
    if (follower && !baseline.phone.inline) {
        const { block } = locatePhone(rest);
        const at = new RegExp(`(?<=[\\r\\n])[ \\t]*${follower}[ \\t]*[:：]`, 'i').exec(rest.slice(block.start, block.end));
        if (at) return insertLine(rest, { insertAt: block.start + at.index, inline: false, newline: current.newline }, line);
    }
    if (current.phone) return mes.slice(0, current.phone.start) + line + mes.slice(current.phone.end);
    return insertLine(mes, current, line);
}
