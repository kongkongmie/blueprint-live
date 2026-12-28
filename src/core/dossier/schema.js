// 手机资料的字段与归一化（契约见 方案/手机资料.md 第一节）。坏值当空，永远返回合法对象。纯函数，存档层也用它。
const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
const line = value => text(value).replace(/\s*\n\s*/g, ' ');
const time = value => Number.isFinite(value) && value > 0 ? value : 0;
const list = value => Array.isArray(value) ? value : [];
const unsafe = new Set(['__proto__', 'constructor', 'prototype']);

/** 比名字、比词条用：全半角、大小写、首尾空白不算差别。 */
export const nameKey = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
/** 关系有方向：甲看乙、乙看甲是两条。 */
export const pairKey = (a, b) => JSON.stringify([nameKey(a), nameKey(b)]);
/** 两种说法都留着，说过的不重复。 */
export const joinText = (x, y, mark) => !y || x?.includes(y) ? x ?? '' : x ? x + mark + y : y;
export const names = value => [...new Map(list(value).map(line).filter(Boolean).map(name => [nameKey(name), name])).values()];
/** 同一个键写了几次，听最后一次的，位置不动。 */
const unique = (rows, key) => [...new Map(rows.map(row => [key(row), row])).values()];

export const worldRows = value => unique(list(value).filter(plain)
    .map(row => ({ key: line(row.key), text: text(row.text) })).filter(row => row.key && row.text), row => nameKey(row.key));

/** 同一批里同一个方向写了几条的，并成一条，几种说法都留着。 */
export function relationRows(value) {
    const out = new Map();
    for (const row of list(value).filter(plain)) {
        const next = { a: line(row.a), b: line(row.b), label: line(row.label), dashed: row.dashed === true };
        if (!next.a || !next.b || nameKey(next.a) === nameKey(next.b)) continue;
        const key = pairKey(next.a, next.b), old = out.get(key);
        out.set(key, old ? { ...old, label: joinText(old.label, next.label, '／'), dashed: old.dashed && next.dashed } : next);
    }
    return [...out.values()];
}
export const castRows = value => unique(list(value).filter(plain)
    .map(row => ({ name: line(row.name), text: text(row.text) })).filter(row => row.name && row.text), row => nameKey(row.name));

const GROUP_STATES = ['new', 'added', 'dismissed'];
export const groupRows = value => unique(list(value).filter(plain).map(row => ({
    name: line(row.name), members: names(row.members), withUser: row.withUser !== false, reason: line(row.reason), state: GROUP_STATES.includes(row.state) ? row.state : 'new',
})).filter(row => row.name && row.members.length > 1), row => nameKey(row.name));

export function storyPeople(value) {
    const out = {};
    for (const [raw, row] of Object.entries(plain(value) ? value : {})) {
        const name = line(raw);
        if (name && !unsafe.has(name) && plain(row)) out[name] = { toUser: text(row.toUser), past: text(row.past) };
    }
    return out;
}
const cardPeople = value => unique(list(value).filter(plain)
    .map(row => ({ name: line(row.name), aliases: names(row.aliases), core: text(row.core) })).filter(row => row.name), row => nameKey(row.name));

/** 卡层：同一张卡的所有开局共用。opening 是最近一次首次清洗的底稿，新开局从它起步。 */
export function normalizeCardFile(raw) {
    const card = plain(raw) ? raw : {}, opening = plain(card.opening) ? card.opening : {};
    return {
        v: 1, name: line(card.name), fingerprint: line(card.fingerprint), cleanedAt: time(card.cleanedAt),
        world: text(card.world), people: cardPeople(card.people),
        opening: { relations: relationRows(opening.relations), cast: castRows(opening.cast), people: storyPeople(opening.people), groups: groupRows(opening.groups) },
    };
}

/** 一张关系网。同层一个聊天只有 main，人生里可以有好几张。 */
export function normalizeDossier(raw) {
    const own = plain(raw) ? raw : {}, at = own.cursor;
    return {
        v: 1, name: line(own.name), cardKeys: names(own.cardKeys), cleanedAt: time(own.cleanedAt), updatedAt: time(own.updatedAt),
        worldExtra: worldRows(own.worldExtra), relations: relationRows(own.relations), cast: castRows(own.cast),
        people: storyPeople(own.people), groups: groupRows(own.groups),
        ifSetting: text(own.ifSetting), prior: text(own.prior),
        touched: Object.fromEntries(Object.entries(plain(own.touched) ? own.touched : {}).filter(([path, on]) => on === true && !unsafe.has(path))),
        cursor: plain(at) && Number.isInteger(at.floor) && at.floor >= 0 ? { floor: at.floor, serial: at.serial ?? null } : null,
    };
}

const each = (raw, normalize) => Object.fromEntries(Object.entries(plain(raw) ? raw : {})
    .filter(([key, value]) => key && !unsafe.has(key) && plain(value)).map(([key, value]) => [key, normalize(value)]));
export const normalizeCardFiles = raw => each(raw, normalizeCardFile);
export const normalizeDossiers = raw => each(raw, normalizeDossier);
/** 用户答过「不在一张网里」的，以后不再问。 */
export const normalizeNetDenied = raw => list(raw).filter(plain)
    .map(row => ({ contactId: line(row.contactId), cardKey: line(row.cardKey), name: line(row.name) })).filter(row => row.contactId && row.name);

/** 同层固定只有这一张网。 */
export const MAIN_NET = 'main';

/** 卡的编号：有头像用头像文件名，否则 cardId。酒馆群聊没有哪一张卡，返回空。 */
export const cardKeyOf = ref => ref?.isGroup ? '' : String(ref?.avatar || ref?.cardId || '');
