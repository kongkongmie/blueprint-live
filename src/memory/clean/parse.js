// 模型的回复 → 手机资料。认得出多少留多少，认不出的写进 warnings；断在半路的分区记在 incomplete，由写入的一方决定保旧。纯函数。
import { isBlankNote } from '../reply-blocks.js';
import { parseCleanPlaces } from '../story-places.js';
import { nameCaller, peopleMentioned } from './names.js';
import { fillPeople, mergePeople, nameKey, readPeopleBlock } from './people.js';
import { cells, partOf, SECTION_NAMES, splitSections } from './sections.js';

const USER = '用户';
const USER_WORDS = ['用户', '我', '玩家', 'user', '<user>', '{{user}}'];
const REQUIRED = ['people', 'world', 'relations', 'cast'];
/** 关系图里的全角括号、竖线和写成一个字的箭头先换成 mermaid 认的。 */
const halfGraph = line => line.replace(/［/g, '[').replace(/］/g, ']').replace(/｜/g, '|').replace(/＞/g, '>').replace(/－/g, '-').replace(/\s*(?:—+>|→)\s*/g, ' --> ');
const header = row => /^(?:甲|名字|群名|[-—:：\s]+)$/.test(row[0]);
const has = value => Array.isArray(value) ? value.length > 0 : !!value;

/** 「- **词条**：内容」一行一条；没有冒号的接在上一条后面。 */
export function readWorldEntries(lines) {
    const entries = [];
    for (const source of lines) {
        const line = source.replace(/^\s*(?:[-*+•·]\s+|\d+[.、)]\s*)/, '').replace(/\*\*|__/g, '').replace(/^\s*#+\s*/, '').trim();
        if (!line || isBlankNote(line)) continue;
        const hit = /^([^:：。，,]{1,30})[:：]\s*(.*)$/.exec(line);
        if (hit) entries.push({ key: hit[1].trim(), text: hit[2].trim() });
        else if (entries.length) entries.at(-1).text += (entries.at(-1).text ? '\n' : '') + line;
        else entries.push({ key: '世界观', text: line });
    }
    return entries.filter(entry => entry.text);
}

/**
 * raw：模型的回复。segments / sources：buildCleanRequest 给的。
 * main：主角 { name, aliases }，世界卡传 null 并把卡名放进 holders。userNames：用户自己的名字。
 * known：已有联系人 [{ name, aliases }]，更新和补缺块时传。sections：这次要了哪几块。
 * parseGraph：dossier/relation-graph.js 的，把 mermaid 读成 [{ a, b, label, dashed }]。
 * missing：没写出来、断在半路的几块，可以单独补。
 */
export function parseClean(raw, { segments = [], sources = [], sections = REQUIRED, main = null, holders = [], userNames = [], known = [], updating = false, truncated = false, parseGraph } = {}) {
    const { blocks, order, cut, warnings } = splitSections(raw, { truncated });
    const lines = key => (blocks.get(key) ?? []).filter(line => !isBlankNote(line));
    const text = key => lines(key).join('\n').trim();
    const users = new Set([...USER_WORDS, ...userNames].filter(Boolean).map(nameKey)), hidden = new Set(holders.map(nameKey));
    const isUser = name => users.has(nameKey(name)), isOut = name => isUser(name) || hidden.has(nameKey(name));

    let listed = readPeopleBlock(lines('people')).filter(person => {
        person.aliases = person.aliases.filter(name => !isOut(name));
        return !isOut(person.name);
    });
    if (cut === 'people') listed = listed.slice(0, -1); // 最后一位多半没写完
    listed = mergePeople(listed, warnings);
    const wantPeople = sections.includes('people');
    const people = !wantPeople ? [] : fillPeople(listed, { segments, sources, main, isUser: isOut, warnings, fallback: !updating && (!truncated || cut !== 'people' && blocks.has('people')) })
        .filter(person => !updating || !known.some(row => [row.name, ...(row.aliases ?? [])].some(name => [person.name, ...person.aliases].map(nameKey).includes(nameKey(name)))));

    // 关系、总览、群聊里的称呼统一成联系人的本名
    let call = nameCaller([...people, ...known], isUser);
    const relations = new Map();
    const graph = lines('relations').map(halfGraph).join('\n').trim();
    for (const row of graph ? parseGraph(graph) : []) {
        const a = call(row.a), b = call(row.b), label = String(row.label ?? '').trim();
        if (!a || !b || a === b || hidden.has(nameKey(a)) || hidden.has(nameKey(b))) continue;
        const key = JSON.stringify([a, b]), old = relations.get(key); // 有方向：甲看乙和乙看甲是两条
        relations.set(key, { a, b, label: [...new Set([old?.label, label])].filter(Boolean).join('／'), dashed: !!row.dashed });
    }
    if (graph && !relations.size) warnings.push('关系图看不懂，没有记下来');
    const cast = new Map();
    for (const line of lines('cast')) {
        let row = cells(line);
        if (row.length < 2) row = /^\s*(?:[-*]\s*)?(?:\*\*)?([^:：]{1,24})(?:\*\*)?[:：]\s*(.+)$/.exec(line)?.slice(1).map(cell => cell.replace(/\*\*/g, '').trim()) ?? [];
        const name = row.length >= 2 && !header(row) ? call(row[0]) : '';
        if (name && name !== USER && !isOut(name)) cast.set(name, { name, text: row.slice(1).filter(Boolean).join('｜') });
    }
    // 关系图、总览里写了，联系人里却没有的
    if (cut !== 'people') {
        const mentions = new Map([...relations.values()].flatMap(row => [row.a, row.b]).filter(name => name !== USER).map(name => [name, '']));
        for (const row of cast.values()) mentions.set(row.name, row.text);
        people.push(...peopleMentioned(mentions, { people, known, segments, sources, isOut, warnings }));
        call = nameCaller([...people, ...known], isUser);
    }
    const everyone = [...people, ...known], groups = [];
    for (const row of lines('groups').map(cells)) {
        if (row.length < 2 || header(row) || !row[0]) continue;
        const listed = row[1].split(/[、,，/；;]/).map(name => name.trim()).filter(Boolean);
        const called = listed.map(call), members = [...new Set(called)].filter(name => everyone.some(person => person.name === name));
        const strangers = listed.filter((name, i) => called[i] !== USER && !members.includes(called[i]));
        if (strangers.length) warnings.push(`群聊「${row[0]}」里的${strangers.join('、')}不在联系人里，去掉了`);
        if (members.length < 3) { warnings.push(`群聊「${row[0]}」凑不够三位成员，没有列出来`); continue; }
        // 第三格漏写时，当用户在群里
        const flag = row[2] ?? '', told = row.length > 3 || (/用户/.test(flag) && flag.length <= 8);
        if (!groups.some(group => group.name === row[0])) groups.push({ name: row[0].slice(0, 40), members, withUser: told ? !/没|无|不/.test(flag) : true, reason: row.slice(told ? 3 : 2).filter(Boolean).join('｜') });
    }
    for (const person of people) person.brief ||= cast.get(person.name)?.text ?? '';

    const entries = readWorldEntries(lines('world'));
    const [relationNow, knowsUser] = ['relationNow', 'knowsUser'].map(key => cut === key ? '' : text(key)); // 断在这里时分不清是不是叙述者的话
    const result = {
        ...(updating ? { worldExtra: entries } : { world: entries.map(entry => `${entry.key}：${entry.text}`).join('\n') }),
        people, relations: [...relations.values()], cast: [...cast.values()], groups: groups.slice(0, 4),
        ifSetting: text('if'), prior: text('prior'), placeData: parseCleanPlaces(text('city'), cut === 'spots' ? '' : text('spots')),
        ...(relationNow && { relationNow }), ...(knowsUser && { knowsUser }), warnings, truncated, incomplete: [], missing: [],
    };
    result.hasAny = has(listed) || [entries, result.relations, result.cast, result.groups, result.ifSetting, result.prior].some(has);
    if (truncated) {
        // 断掉的那块和后面还没写到的，都不算写完
        const done = new Set(order.filter(key => key !== cut).map(key => partOf(key)));
        if (cut) done.delete(partOf(cut));
        result.incomplete = sections.filter(key => !done.has(key));
        warnings.push('回复没写完就断了，没写到的：' + result.incomplete.map(key => SECTION_NAMES[key]).join('、'));
    }
    if (!updating) {
        const values = { people: listed, world: entries, relations: result.relations, cast: result.cast };
        result.missing = sections.filter(key => result.incomplete.includes(key) || (REQUIRED.includes(key) && !has(values[key])));
        for (const key of result.missing) if (!result.incomplete.includes(key)) warnings.push(`没有写出「${SECTION_NAMES[key]}」`);
    }
    return result;
}

/** 没写出来、断在半路的几块沿用旧的；没有旧的就先用救回来的。kept 是沿用了旧资料的分区。 */
export function keepOld(result, old = {}) {
    const next = { ...result }, kept = [];
    for (const [section, field] of Object.entries({ world: 'world', relations: 'relations', cast: 'cast', groups: 'groups', if: 'ifSetting', prior: 'prior' })) {
        const missing = result.incomplete.includes(section) || result.missing?.includes(section);
        if (missing && has(old[field])) { next[field] = structuredClone(old[field]); kept.push(section); }
    }
    const lost = !!result.missing?.includes('people') && !result.incomplete.includes('people'); // 整块没写：名单是程序认的，听旧的
    if (lost || result.incomplete.includes('people') || !result.people.length) {
        const fill = (mine, more) => {
            const names = new Set(mine.flatMap(person => [person.name, ...(person.aliases ?? [])]).map(nameKey));
            return [...mine, ...structuredClone(more.filter(person => !names.has(nameKey(person.name))))];
        };
        const before = old.people ?? [];
        next.people = lost ? fill(before, result.people) : fill(result.people, before);
        if (before.length) kept.push('people');
    }
    return { result: next, kept };
}
