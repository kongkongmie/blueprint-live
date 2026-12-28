// 把清洗结果并进资料。首次清洗整份换新（用户手改过的留着），更新清洗先出前后对比，用户勾了才写。纯函数。
import { castRows, groupRows, nameKey, names, normalizeCardFile, normalizeDossier, pairKey, relationRows, worldRows } from './schema.js';
import { isTouched, personPath, rowPath, TABLES, untouch } from './paths.js';
import { nameFinder } from './people-names.js';
import { parseGraph } from './relation-graph.js';
import { castLine, relationLine } from './resolve.js';
import { splitWorld } from './world-text.js';

const USER = new Set(['用户', '{{user}}', 'user', '<user>'].map(nameKey));
const text = value => typeof value === 'string' ? value.trim() : '';
const rowsOf = value => (Array.isArray(value) ? value : []).filter(row => row && typeof row === 'object');

/** 把结果里的人名统一成资料里的本名；用户一律写「用户」，不当联系人。 */
function tidy(result, cards, dossier) {
    const find = nameFinder(...cards.map(card => card.people), Object.keys(dossier.people).map(name => ({ name })), rowsOf(result?.people));
    const who = name => USER.has(nameKey(name)) ? '用户' : find(name);
    const people = new Map();
    for (const row of rowsOf(result?.people)) {
        const name = who(String(row.name ?? '').trim());
        if (!name || name === '用户') continue;
        const old = people.get(name);
        const both = field => [...new Set([old?.[field], text(row[field])].filter(Boolean))].join('\n');
        people.set(name, { name, aliases: names([...(old?.aliases ?? []), String(row.name).trim(), ...names(row.aliases)]).filter(alias => nameKey(alias) !== nameKey(name)),
            core: both('core'), toUser: both('toUser'), past: both('past'), brief: both('brief') });
    }
    return {
        people: [...people.values()],
        relations: relationRows(rowsOf(typeof result?.relations === 'string' ? parseGraph(result.relations) : result?.relations).map(row => ({ ...row, a: who(row.a), b: who(row.b) }))),
        cast: castRows(rowsOf(result?.cast).map(row => ({ ...row, name: who(row.name) }))).filter(row => row.name !== '用户'),
        groups: groupRows(rowsOf(result?.groups).map(row => ({ ...row, members: names(row.members).map(who).filter(name => name !== '用户'), state: 'new' }))),
    };
}

/** 换上新的一表，用户手改过的行原样留着（手动删掉的也不再冒出来）。 */
function keepTouched(table, old, next, touched) {
    const { name } = TABLES[table], mine = row => isTouched(touched, rowPath(table, row));
    const kept = new Map(old.filter(mine).map(row => [nameKey(name(row)), row]));
    const out = next.flatMap(row => {
        const key = nameKey(name(row)), own = kept.get(key);
        kept.delete(key);
        return own ? [own] : mine(row) ? [] : [row];
    });
    return [...out, ...kept.values()];
}

/**
 * 首次清洗。state = { card, dossier, cardKey, name, fingerprint, cursor, now }：card 是这张卡的卡层，dossier 是要写进去的那张网，
 * name 是卡名（网还没名字时也用它）。返回新的 { card, dossier }，不改传入的。
 * 卡层里这次没提到的人留着：那是别的开局洗出来的。
 */
export function applyFirst(state, result) {
    const card = normalizeCardFile(state.card), old = normalizeDossier(state.dossier), { touched } = old;
    const next = tidy(result, [card], old), now = state.now ?? Date.now();
    const world = text(result?.world);
    if (world && !(card.world && isTouched(touched, 'world'))) card.world = world;
    for (const person of next.people) {
        const core = person.core || person.brief;
        const known = card.people.find(row => nameKey(row.name) === nameKey(person.name));
        if (!known) { card.people.push({ name: person.name, aliases: person.aliases, core }); continue; }
        known.aliases = names([...known.aliases, ...person.aliases]);
        if (core && !(known.core && isTouched(touched, personPath(known.name, 'core')))) known.core = core;
    }
    const people = Object.fromEntries(next.people.map(({ name, toUser, past }) => [name, { toUser, past }]));
    Object.assign(card, {
        name: state.name || card.name, fingerprint: state.fingerprint || card.fingerprint, cleanedAt: now,
        opening: { relations: next.relations, cast: next.cast, people, groups: next.groups },
    });

    const mine = structuredClone(people);
    for (const [name, row] of Object.entries(old.people)) for (const field of ['toUser', 'past']) {
        if (isTouched(touched, personPath(name, field))) mine[name] = { toUser: '', past: '', ...mine[name], [field]: row[field] };
    }
    const added = old.groups.filter(group => group.state !== 'new');
    const dossier = {
        ...old, name: old.name || state.name || '', cardKeys: names([...old.cardKeys, state.cardKey]), cleanedAt: now, updatedAt: now, cursor: state.cursor ?? null, people: mine,
        ...Object.fromEntries(['worldExtra', 'relations', 'cast'].map(table => [table, keepTouched(table, old[table], next[table] ?? [], touched)])),
        // 建过、忽略过的群留着原来的记录，不再问一遍
        groups: [...added, ...keepTouched('groups', old.groups.filter(group => group.state === 'new'), next.groups, touched)
            .filter(group => !added.some(done => nameKey(done.name) === nameKey(group.name)))],
        ifSetting: isTouched(touched, 'ifSetting') ? old.ifSetting : text(result?.ifSetting),
        prior: isTouched(touched, 'prior') ? old.prior : text(result?.prior),
    };
    return { card: normalizeCardFile(card), dossier: normalizeDossier(dossier) };
}

const groupLine = group => group ? `${group.name}（${group.members.join('、')}${group.withUser ? '' : '；没有用户'}）${group.reason}` : '';

const worldBase = files => new Map(files.flatMap(file => splitWorld(file.world)).filter(row => row.key).map(row => [nameKey(row.key), row.text]));

/** 这一条现在写着什么，和 planUpdate 给的 before 同一种写法。写入前拿它核对，对比期间又被改过的不盖。 */
export function currentOf(dossier, cards, { id, kind, value }) {
    const same = table => dossier[table].find(row => nameKey(rowPath(table, row)) === nameKey(id));
    if (kind === 'world') return same('worldExtra')?.text ?? worldBase(cards).get(nameKey(value.key)) ?? '';
    if (kind === 'relation') { const row = same('relations'); return row ? relationLine(row) : ''; }
    if (kind === 'cast') { const row = same('cast'); return row ? castLine(row) : ''; }
    if (kind === 'group') return groupLine(same('groups'));
    if (kind === 'if') return dossier.ifSetting;
    const field = ['toUser', 'past'].find(key => id === personPath(value.name, key)), row = dossier.people[value.name];
    return field ? row?.[field] ?? '' : [row?.toUser, row?.past].filter(Boolean).join('\n');
}

/**
 * 更新清洗的前后对比，什么都不写。编号就是那一项的路径；touched 为真的，界面默认不勾。
 * cards 传这张网用到的卡层（一份或几份），用来认别名、拿世界观的原文作对比。value 是勾选后要写进去的内容。
 */
export function planUpdate(dossier, result, cards = []) {
    const own = normalizeDossier(dossier), files = [cards].flat().map(normalizeCardFile), next = tidy(result, files, own);
    const changes = [];
    const push = (kind, id, title, before, after, value, touched = isTouched(own.touched, id)) => {
        if (after && before !== after) changes.push({ id, kind, title, before, after, touched, value });
    };
    const base = worldBase(files);
    const extra = typeof result?.worldExtra === 'string' ? splitWorld(result.worldExtra) : result?.worldExtra;
    for (const row of worldRows(extra)) {
        const key = nameKey(row.key), id = rowPath('worldExtra', row), old = own.worldExtra.find(item => nameKey(item.key) === key);
        push('world', id, row.key, old?.text ?? base.get(key) ?? '', row.text, row, isTouched(own.touched, id) || (!old && base.has(key) && isTouched(own.touched, 'world')));
    }
    for (const row of next.relations) {
        const old = own.relations.find(item => pairKey(item.a, item.b) === pairKey(row.a, row.b));
        push('relation', rowPath('relations', row), `${row.a} → ${row.b}`, old ? relationLine(old) : '', relationLine(row), row);
    }
    for (const row of next.cast) {
        const old = own.cast.find(item => nameKey(item.name) === nameKey(row.name));
        push('cast', rowPath('cast', row), row.name, old ? castLine(old) : '', castLine(row), row);
    }
    for (const person of next.people) {
        const old = own.people[person.name];
        if (!old && !files.some(file => file.people.some(row => nameKey(row.name) === nameKey(person.name)))) {
            push('person', personPath(person.name), person.name, '', [person.core || person.brief, person.toUser, person.past].filter(Boolean).join('\n'), person);
            continue;
        }
        for (const [field, label] of [['toUser', '对用户'], ['past', '经历']]) {
            push('person', personPath(person.name, field), `${person.name} · ${label}`, old?.[field] ?? '', person[field], { name: person.name, [field]: person[field] });
        }
    }
    const crew = group => JSON.stringify(group.members.map(nameKey).sort());
    for (const group of next.groups) {
        if (own.groups.some(item => nameKey(item.name) === nameKey(group.name) || crew(item) === crew(group))) continue;
        push('group', rowPath('groups', group), group.name, '', groupLine(group), group);
    }
    push('if', 'ifSetting', 'IF 设定', own.ifSetting, text(result?.ifSetting), text(result?.ifSetting));
    return { base: { cardKeys: own.cardKeys, cleanedAt: own.cleanedAt }, changes };
}

/** 写进勾选的几条，返回新的开局层。新出场的人的基础人设不归开局层，由写入的一方放进候选名单。 */
export function applyUpdate(dossier, changes, ids, now = Date.now()) {
    const next = normalizeDossier(dossier), picked = new Set(ids);
    const tables = { world: 'worldExtra', relation: 'relations', cast: 'cast', group: 'groups' };
    for (const { id, kind, value } of changes) {
        if (!picked.has(id)) continue;
        if (kind === 'if') next.ifSetting = value;
        else if (kind === 'person') {
            const { name, toUser, past } = value, old = next.people[name];
            next.people[name] = { toUser: toUser ?? old?.toUser ?? '', past: past ?? old?.past ?? '' };
        } else if (Object.hasOwn(tables, kind)) {
            const table = tables[kind], { name } = TABLES[table];
            const index = next[table].findIndex(row => nameKey(name(row)) === nameKey(name(value)));
            next[table].splice(index < 0 ? next[table].length : index, 1, value);
        }
        next.touched = untouch(next.touched, id); // 用户点头换掉的，就不再算手改
    }
    if (picked.size) next.updatedAt = now;
    return normalizeDossier(next);
}
