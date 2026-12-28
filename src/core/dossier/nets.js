// 关系网：一张网里的人互相认识，共用一份世界观、关系图和总览。同层一个聊天只有 main；人生里每张卡的人先自成一张。
// 全是纯函数，state = { contacts, dossiers }，不改传入的。写存档在 api.js。
import { joinText, MAIN_NET, nameKey, names, normalizeCardFile, normalizeDossier, pairKey } from './schema.js';
import { editDossier } from './edit.js';
import { splitWorld } from './world-text.js';

const person = contact => !!contact?.name && contact.kind !== 'group' && !contact.isBrain;
const own = (object, key) => Object.hasOwn(object ?? {}, key) ? object[key] : undefined;

/** 每张网和里面的联系人。story 为真时没写 netId 的都算 main；人生里还没归网的收在最后一项，id 是空串。 */
export function listNets({ contacts = {}, dossiers = {} } = {}, { story = false } = {}) {
    const ids = new Set([...(story ? [MAIN_NET] : []), ...Object.keys(dossiers)]), rows = new Map([...ids].map(id => [id, []]));
    const loose = [];
    for (const contact of Object.values(contacts)) {
        if (!person(contact)) continue;
        const id = contact.netId || (story ? MAIN_NET : '');
        (rows.get(id) ?? loose).push(contact.id);
    }
    const out = [...rows].map(([id, contactIds]) => {
        const { name, cardKeys, cleanedAt } = normalizeDossier(own(dossiers, id));
        return { id, name, cardKeys, cleanedAt, contactIds };
    });
    return loose.length ? [...out, { id: '', name: '', cardKeys: [], cleanedAt: 0, contactIds: loose }] : out;
}

/**
 * 乙网并进甲网，两边写的都留着。返回 { dossier, conflicts }：
 * conflicts = [{ id, kind, title, mine, theirs }]，同一处两边写得不一样的；用户挑了哪边，就用 updateDossier(网, id, 那边的内容) 换掉。
 * 传了 cardFiles 才比得出两张卡自己的世界观冲突（聊天时两条都带，见 mergeWorld）。
 */
export function joinNets(first, second, cardFiles = {}) {
    const a = normalizeDossier(first), b = normalizeDossier(second), conflicts = [];
    const clash = (id, kind, title, mine, theirs, extra = {}) => conflicts.push({ id, kind, title, mine, theirs, ...extra });
    const suffix = b.name || '另一张网';

    const worldOf = net => new Map(net.cardKeys.flatMap(key => splitWorld(normalizeCardFile(own(cardFiles, key)).world)).filter(row => row.key).map(row => [nameKey(row.key), row]));
    const theirsWorld = worldOf(b);
    for (const [key, row] of worldOf(a)) {
        const other = theirsWorld.get(key);
        if (other && other.text !== row.text && ![a, b].some(net => net.worldExtra.some(item => nameKey(item.key) === key))) clash(`worldExtra.${row.key}`, 'world', row.key, row.text, other.text);
    }
    const worldExtra = [...a.worldExtra];
    for (const row of b.worldExtra) {
        const old = a.worldExtra.find(item => nameKey(item.key) === nameKey(row.key));
        if (old?.text === row.text) continue;
        if (old) clash(`worldExtra.${old.key}`, 'world', old.key, old.text, row.text, { duplicate: `${row.key}（${suffix}）` });
        worldExtra.push(old ? { key: `${row.key}（${suffix}）`, text: row.text } : row);
    }
    const relations = new Map(a.relations.map(row => [pairKey(row.a, row.b), row]));
    for (const row of b.relations) {
        const key = pairKey(row.a, row.b), old = relations.get(key);
        if (old && old.label !== row.label) clash(`relations.${old.a}→${old.b}`, 'relation', `${old.a} → ${old.b}`, old.label, row.label, { mineDashed: old.dashed, theirsDashed: row.dashed });
        relations.set(key, old ? { ...old, label: joinText(old.label, row.label, '／'), dashed: old.dashed && row.dashed } : row);
    }
    const cast = new Map(a.cast.map(row => [nameKey(row.name), row]));
    for (const row of b.cast) {
        const old = cast.get(nameKey(row.name));
        if (old && old.text !== row.text) clash(`cast.${old.name}`, 'cast', old.name, old.text, row.text);
        cast.set(nameKey(row.name), old ? { ...old, text: joinText(old.text, row.text, '；') } : row);
    }
    const people = structuredClone(a.people);
    for (const [name, row] of Object.entries(b.people)) {
        const key = Object.keys(people).find(known => nameKey(known) === nameKey(name)) ?? name, old = people[key];
        for (const [field, title] of [['toUser', '对用户'], ['past', '经历']]) {
            if (old?.[field] && row[field] && old[field] !== row[field]) clash(`people.${key}.${field}`, 'person', `${key} · ${title}`, old[field], row[field]);
        }
        people[key] = { toUser: joinText(old?.toUser, row.toUser, '\n'), past: joinText(old?.past, row.past, '\n') };
    }
    const groups = [...a.groups];
    for (const group of b.groups) {
        const old = groups.find(item => nameKey(item.name) === nameKey(group.name));
        if (!old) groups.push(group);
        else if (JSON.stringify(old.members.map(nameKey).sort()) !== JSON.stringify(group.members.map(nameKey).sort())) groups.push({ ...group, name: `${group.name}（${suffix}）` });
    }
    if (a.ifSetting && b.ifSetting && a.ifSetting !== b.ifSetting) clash('ifSetting', 'if', 'IF 设定', a.ifSetting, b.ifSetting);
    return {
        dossier: normalizeDossier({
            ...a, name: a.name || b.name, cardKeys: names([...a.cardKeys, ...b.cardKeys]), cleanedAt: Math.max(a.cleanedAt, b.cleanedAt),
            worldExtra, relations: [...relations.values()], cast: [...cast.values()], people, groups,
            ifSetting: joinText(a.ifSetting, b.ifSetting, '\n'), prior: joinText(a.prior, b.prior, '\n'), touched: { ...b.touched, ...a.touched },
        }),
        conflicts,
    };
}

/**
 * 把一个人挪到另一张网，返回新的 { contacts, dossiers }。跟着走的是 TA 自己的：总览、和用户的关系与经历、TA 与用户之间的线。
 * 和旧网里别人的线留在旧网，挪回来还在。目标网不存在就用 TA 自己的卡新开一张。
 */
export function moveContact({ contacts, dossiers }, contactId, netId) {
    const contact = own(contacts, contactId);
    if (!person(contact) || !netId) throw new TypeError('没有这个联系人，或没说挪到哪张网');
    const from = contact.netId || '';
    if (from === netId) return { contacts, dossiers };
    const mine = [contact.name, ...(contact.aliases ?? [])].map(nameKey), isMine = name => mine.includes(nameKey(name));
    const toUser = row => (isMine(row.a) && nameKey(row.b) === '用户') || (isMine(row.b) && nameKey(row.a) === '用户');
    const old = normalizeDossier(own(dossiers, from));
    const bag = {
        cast: old.cast.filter(row => isMine(row.name)), relations: old.relations.filter(toUser),
        people: Object.fromEntries(Object.entries(old.people).filter(([name]) => isMine(name))),
    };
    const target = own(dossiers, netId) ?? { name: contact.name, cardKeys: [contact.cardAvatar].filter(Boolean) };
    const { dossier, conflicts } = joinNets(target, bag);
    const next = { ...dossiers, [netId]: dossier };
    if (from && own(dossiers, from)) next[from] = normalizeDossier({ ...old, cast: old.cast.filter(row => !isMine(row.name)),
        relations: old.relations.filter(row => !toUser(row)), people: Object.fromEntries(Object.entries(old.people).filter(([name]) => !isMine(name))) });
    return { contacts: { ...contacts, [contactId]: { ...contact, netId } }, dossiers: next, conflicts };
}

const denies = (denied, row) => denied.some(item => item.contactId === row.contactId && (!item.cardKey || !row.cardKey || item.cardKey === row.cardKey) && nameKey(item.name) === nameKey(row.name));

/**
 * 新导入的人和已有的人可能是熟人，只列出来给用户看，绝不自动并。
 * 返回 [{ name, contactId, contactName, netId, cardKey, by }]；by：same 名字或别名对上了，theirs 新资料里提到了已有的人，mine 已有的人的资料里提到了新来的人。
 * options：cardKey 新人来自哪张卡，netId 新人已经在哪张网（同网的不用问），denied 答过「不是」的。
 */
export function matchNets(result, contacts, dossiers, { cardKey = '', netId = '', denied = [] } = {}) {
    const people = (result?.people ?? []).filter(row => row?.name).map(row => ({ ...row, names: names([row.name, ...(row.aliases ?? [])]) }));
    const mentions = (text, list) => list.some(name => [...name].length > 1 && text.includes(nameKey(name)));
    const textOf = value => nameKey(typeof value === 'string' ? value : JSON.stringify(value ?? ''));
    const shared = textOf([result?.world, result?.relations, result?.cast, result?.prior, result?.ifSetting]);
    const out = [];
    for (const contact of Object.values(contacts ?? {})) {
        if (!person(contact) || (netId && contact.netId === netId)) continue;
        const mine = names([contact.name, ...(contact.aliases ?? [])]), net = normalizeDossier(own(dossiers, contact.netId));
        const about = Object.entries(net.people).find(([name]) => mine.some(alias => nameKey(alias) === nameKey(name)))?.[1];
        const myText = textOf([contact.personaCard, about, net.relations.filter(row => mine.some(name => [row.a, row.b].map(nameKey).includes(nameKey(name))))]);
        const rows = people.flatMap(row => {
            const by = row.names.some(name => mine.some(alias => nameKey(alias) === nameKey(name))) ? 'same'
                : mentions(textOf([row.core, row.toUser, row.past, row.brief]), mine) ? 'theirs' : mentions(myText, row.names) ? 'mine' : '';
            return by ? [{ name: row.name, contactId: contact.id, contactName: contact.name, netId: contact.netId || '', cardKey, by }] : [];
        });
        // 只在世界观、关系图这些公共的地方提到，算第一位提的
        if (!rows.length && people.length && mentions(shared, mine)) rows.push({ name: people[0].name, contactId: contact.id, contactName: contact.name, netId: contact.netId || '', cardKey, by: 'theirs' });
        out.push(...rows.filter(row => !denies(denied, row)));
    }
    return out;
}

/** Resolve conflicts after explicit choice; omitted means retain both. Never mutate the source cards. */
export function chooseNetConflicts(dossier, conflicts, choices = {}) {
    let next = normalizeDossier(dossier);
    for (const conflict of conflicts ?? []) {
        const choice = Object.hasOwn(choices, conflict.id) && choices[conflict.id];
        if (!['mine', 'theirs'].includes(choice)) continue;
        const text = conflict[choice];
        if (conflict.duplicate) next.worldExtra = next.worldExtra.filter(row => row.key !== conflict.duplicate);
        const value = conflict.kind === 'relation' ? { label: text, dashed: !!conflict[choice + 'Dashed'] } : text;
        next = editDossier({ dossier: next }, conflict.id, value).dossier;
    }
    return next;
}
