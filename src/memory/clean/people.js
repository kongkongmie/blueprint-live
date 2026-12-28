// 联系人这一块：认名字、按编号搬原文、去重合并，漏掉的用程序认人补上。纯函数。
import { looksLikePerson, peopleInEntry, readName } from '../lore-people.js';
import { isBlankNote } from '../reply-blocks.js';
import { FIELD } from './sections.js';
import { readIds, takeSegments } from './segments.js';

const FIELDS = { 基础: 'core', 对用户: 'toUser', 经历: 'past', 简述: 'brief' };
export const nameKey = name => String(name ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const bare = line => line.replace(/^\s*(?:[#＃]+|[-*+•·]\s|\d+[.、)])\s*/, '').replace(/\*\*|__|[【】]/g, '').replace(/[:：]\s*$/, '').trim();

function readHeader(line) {
    const [first, ...rest] = bare(line).split(/[｜|]/);
    const who = readName(first || '{{');
    if (!who) return null;
    const more = rest.join('、').split(/[、,，/；;]/).map(text => readName(text.replace(/^别名[:：]?/, '') || '{{')?.name).filter(name => name && !isBlankNote(name));
    return { name: who.name, aliases: [...new Set([...who.aliases, ...more])].filter(name => name !== who.name) };
}

/** 联系人分区 → [{ name, aliases, core, toUser, past: 编号文字, brief }]。 */
export function readPeopleBlock(lines) {
    const people = [];
    let person = null, field = '';
    lines.forEach((line, at) => {
        if (!line.trim()) return;
        const hit = FIELD.exec(line);
        if (hit) {
            if (!person) return;
            field = FIELDS[hit[1]];
            person[field] = [person[field], hit[2]].filter(Boolean).join('、');
            return;
        }
        const next = lines.slice(at + 1).find(row => row.trim()) ?? '';
        const header = /^\s*[#＃]/.test(line) || (FIELD.test(next) && !/[。！？]/.test(line)) ? readHeader(line) : null;
        if (header) { people.push(person = { ...header, core: '', toUser: '', past: '', brief: '' }); field = ''; }
        else if (person && field === 'brief') person.brief += line.trim();
        else if (person && field && /^\s*(?:[-*]\s*)?[第#[［【]?\s*[\d０-９]/.test(line)) person[field] += '、' + line.trim(); // 编号写成了几行
    });
    return people;
}

/** 一个人在前面写过，后面又用别名写了一遍：并成一个。只有别名撞上别名的不算同一个人。 */
export function mergePeople(list, warnings) {
    const out = [];
    for (const person of list) {
        const key = nameKey(person.name), keys = person.aliases.map(nameKey);
        const same = out.find(row => nameKey(row.name) === key || row.aliases.some(alias => nameKey(alias) === key) || keys.includes(nameKey(row.name)));
        if (!same) { out.push({ ...person, aliases: [...person.aliases] }); continue; }
        if (nameKey(same.name) !== key) warnings.push(`「${person.name}」和「${same.name}」是同一个人，合在一起了`);
        same.aliases = [...new Set([...same.aliases, person.name, ...person.aliases])].filter(name => nameKey(name) !== nameKey(same.name));
        for (const field of Object.values(FIELDS)) same[field] = [same[field], person[field]].filter(Boolean).join('、');
    }
    return out;
}

/** 程序自己认人：每份素材里写着「姓名：」的。 */
export function programPeople(sources) {
    return sources.flatMap(source => peopleInEntry({ content: source.content, title: source.title }).filter(looksLikePerson));
}

/** 同一段被两个人引用：照给，记一笔；整段只写着另一个人名字的，只归那个人。 */
function shareIds(rows, segments, warnings) {
    const named = (person, text) => [person.name, ...person.aliases].some(name => [...name].length > 1 && text.includes(nameKey(name)));
    const users = new Map();
    for (const row of rows) for (const id of new Set(Object.values(row.ids).flat())) users.set(id, [...(users.get(id) ?? []), row]);
    const shared = new Map();
    for (const [id, owners] of users) {
        if (owners.length < 2) continue;
        const text = nameKey(segments[id - 1].raw), about = owners.filter(row => named(row.person, text));
        const drop = about.length ? owners.filter(row => !about.includes(row)) : [];
        for (const row of drop) for (const field of Object.keys(row.ids)) row.ids[field] = row.ids[field].filter(own => own !== id);
        for (const row of drop) warnings.push(`第 ${id} 段写的是「${about[0].person.name}」，没有给「${row.person.name}」`);
        const left = owners.filter(row => !drop.includes(row)).map(row => row.person.name);
        if (left.length > 1) shared.set(left.join('、'), [...(shared.get(left.join('、')) ?? []), id]);
    }
    for (const [who, ids] of shared) warnings.push(`第 ${ids.join('、')} 段${who}都引用了，看看有没有写混`);
    return rows;
}

/**
 * 编号换成原文。main = 卡的主角（世界卡没有），漏了就用角色描述补上。
 * fallback 关掉时不补漏掉的人：更新只写新出场的，断在半路的留给补全。
 */
export function fillPeople(list, { segments, sources, main = null, isUser, fallback = true, warnings }) {
    const found = programPeople(sources);
    const mine = person => {
        const keys = [person.name, ...person.aliases].map(nameKey);
        return [...new Set(found.filter(row => [row.name, ...row.aliases].some(name => keys.includes(nameKey(name)))).map(row => row.text.trim()))].join('\n\n');
    };
    const mainText = () => sources.filter(source => /^(?:char_)?(?:desc|description|personality)$/.test(source.source?.type ?? source.type ?? '')).map(source => source.content.trim()).join('\n\n');
    const mainKeys = main ? [main.name, ...(main.aliases ?? [])].map(nameKey) : [];
    const exact = person => [person.name, ...person.aliases].some(name => mainKeys.includes(nameKey(name)));
    // 卡名「既白」、模型写「沈既白」，也是同一个人
    const chief = main && (list.find(exact) ?? list.find(person => nameKey(person.name).includes(mainKeys[0]) || mainKeys[0].includes(nameKey(person.name))));
    const isMain = person => person === chief;
    const cited = shareIds(list.map(source => {
        const person = isMain(source) ? { ...source, aliases: [...new Set([...source.aliases, main.name, ...(main.aliases ?? [])])].filter(name => nameKey(name) !== nameKey(source.name)) } : source;
        const ids = {}, prose = {};
        for (const field of ['toUser', 'past', 'core']) {
            const read = readIds(person[field], segments.length);
            if (read.bad.length) warnings.push(`「${person.name}」有对不上的编号：${read.bad.join('、')}`);
            if (read.prose && !isBlankNote(person[field])) prose[field] = person[field];
            // 同一段只归一处：先算对用户，再算经历，剩下的才是基础
            ids[field] = read.ids.filter(id => !Object.values(ids).some(used => used.includes(id)));
        }
        return { source, person, ids, prose };
    }), segments, warnings);
    const out = cited.map(({ source, person, ids, prose }) => {
        const text = Object.fromEntries(Object.entries(ids).map(([field, rows]) => [field, takeSegments(segments, rows) || prose[field] || '']));
        const brief = isBlankNote(person.brief) ? '' : person.brief;
        if (!Object.values(ids).some(rows => rows.length)) {
            const own = mine(person) || (isMain(source) ? mainText() : '');
            warnings.push(own ? `「${person.name}」没有可用的编号，照抄了程序认出来的那段` : `「${person.name}」没写编号，只留下一句简述`);
            text.core = own || text.core || brief;
        } else if (brief && !text.core.includes(brief)) text.core = [text.core, brief].filter(Boolean).join('\n'); // 没有编号可引的那件事
        return { name: person.name, aliases: person.aliases, core: text.core, toUser: text.toUser, past: text.past, brief };
    });
    if (!fallback) return out;
    const has = name => out.some(row => [row.name, ...row.aliases].some(own => nameKey(own) === nameKey(name)));
    const add = person => { out.push({ toUser: '', past: '', brief: '', ...person }); warnings.push(`模型漏了「${person.name}」，用原文补上了`); };
    if (main && !chief) {
        const core = mine(main) || mainText();
        if (core) add({ name: main.name, aliases: main.aliases ?? [], core });
    }
    for (const row of found) if (!has(row.name) && !row.aliases.some(has) && !isUser(row.name)) add({ name: row.name, aliases: row.aliases, core: mine(row) });
    return out;
}
