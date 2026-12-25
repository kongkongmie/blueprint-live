import { sectionBlocks, tokenize } from '../memory/output-protocol.js';
import { stripThinking } from '../memory/line-protocol.js';

export const PEEK_LABELS = Object.freeze({
    lock: '锁屏', remarks: '备注', wechat: '微信', chats: '聊天', album: '相册',
    calls: '通话', notes: '备忘录', search: '搜索记录', orders: '订单',
});
export const PEEK_SECTIONS = Object.keys(PEEK_LABELS);

const sectionByTag = new Map(PEEK_SECTIONS.map(key => [key === 'search' ? '搜索' : PEEK_LABELS[key], key]));
const splitFields = line => line.split(/[｜|]/).map(field => field.trim());
const empty = line => line === '空空的';

function row(key, line) {
    // 微信、相册后面的格子是选填的，空着的去掉
    const optional = { wechat: 3, album: 2 }[key] ?? Infinity;
    const fields = splitFields(line).filter((value, i) => value || i < optional);
    const [a, b, c, d] = fields;
    if (fields.some(value => !value)) return null;
    switch (key) {
        case 'lock': return { wallpaper: a, notifications: fields.slice(1) };
        case 'remarks': return { user: a, others: fields.slice(1) };
        case 'wechat': {
            const flags = fields.slice(3);
            if (fields.length < 3 || flags.length > 2 || flags.some(flag => !['置顶', '免打扰'].includes(flag))) return null;
            return { name: a, last: b, time: c, pinned: flags.includes('置顶'), muted: flags.includes('免打扰') };
        }
        case 'chats': {
            const match = /^([^:：]+)[:：]\s*(\S.*)$/.exec(line);
            return match ? { speaker: match[1].trim(), text: match[2] } : null;
        }
        case 'album': return (fields.length === 2 || (fields.length === 3 && c === '隐藏相册'))
            ? { description: a, time: b, hidden: !!c } : null;
        case 'calls': return fields.length === 4 && ['呼入', '呼出', '未接'].includes(b)
            ? { name: a, direction: b, duration: c, time: d } : null;
        case 'notes': return fields.length === 2 ? { title: a, text: b } : null;
        case 'search': return fields.length === 1 ? a : null;
        case 'orders': return fields.length === 3 && ['外卖', '购物'].includes(a)
            ? { type: a, text: b, time: c } : null;
        default: return null;
    }
}

const singleton = key => key === 'lock' || key === 'remarks';
export const emptyPeekSection = key => singleton(key) ? null : [];

// 缺段与明确输出空段分开。截断的最后一段须有闭合标签才能入库。
export function parsePeekOutput(raw, { truncated = false, requested = PEEK_SECTIONS } = {}) {
    const sections = {};
    const blocks = sectionBlocks(tokenize(stripThinking(raw), 'peek'), { truncated });
    for (const [heading, lines] of blocks) {
        const [, label, name] = /^(\S+)(?:\s+(.+))?$/.exec(heading) ?? [];
        const key = sectionByTag.get(label);
        if (!key || key !== 'chats' && name) continue;
        const bodies = lines.filter(body => body && !/^(?:（[^）]*）|\([^)]*\))$/.test(body));
        const explicitlyEmpty = bodies.some(empty);
        const rows = bodies.filter(body => !empty(body)).map(body => row(key, body)).filter(item => item !== null);
        if (!requested.includes(key) || (!rows.length && !explicitlyEmpty)) continue;
        if (singleton(key)) {
            if (rows.length || !Object.hasOwn(sections, key)) sections[key] = rows[0] ?? null;
        } else if (key === 'chats') {
            const chats = sections.chats ??= [];
            if (name && rows.length && !chats.some(chat => chat.name === name)) chats.push({ name, messages: rows });
        } else {
            (sections[key] ??= []).push(...rows);
        }
    }
    return sections;
}

const normalizedName = name => String(name ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

export function visiblePeekSections(sections, userName) {
    const aliases = new Set([userName, sections.remarks?.user, '用户', '我', '你', '{{user}}'].filter(Boolean).map(normalizedName));
    const other = item => !aliases.has(normalizedName(item.name));
    return {
        ...Object.fromEntries(PEEK_SECTIONS.map(key => [key, emptyPeekSection(key)])),
        ...sections,
        wechat: (sections.wechat ?? []).filter(other),
        chats: (sections.chats ?? []).filter(other).slice(0, 2),
    };
}
