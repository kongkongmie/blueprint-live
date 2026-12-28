// 用户在资料页手改一项。改过的记进 touched，更新清洗不会直接盖掉。纯函数。
import { nameKey, normalizeCardFile, normalizeDossier } from './schema.js';
import { isTouched, parsePath, personPath, rowPath, TABLES } from './paths.js';
import { parseGraph } from './relation-graph.js';
import { nameFinder } from './people-names.js';

const bad = path => new TypeError(`资料里没有这一项：${path}`);
const at = (rows, name, read) => rows.findIndex(row => nameKey(read(row)) === nameKey(name));

/** state = { card, dossier }，返回改好的 { card, dossier, layer }，layer 说明动的是卡层还是本开局。 */
export function editDossier(state, path, value) {
    const card = normalizeCardFile(state.card), dossier = normalizeDossier(state.dossier);
    const { head, field, ...parsed } = parsePath(path);
    const name = head === 'people' ? nameFinder(card.people)(parsed.name) : parsed.name;
    const touch = key => { if (!isTouched(dossier.touched, key)) dossier.touched[key] = true; };
    const done = layer => ({ card: normalizeCardFile(card), dossier: normalizeDossier(dossier), layer });

    if (!name && head === 'world') { card.world = String(value ?? ''); touch('world'); return done('card'); }
    if (!name && (head === 'ifSetting' || head === 'prior')) { dossier[head] = String(value ?? ''); touch(head); return done('opening'); }

    if (Object.hasOwn(TABLES, head)) {
        const table = TABLES[head], before = dossier[head];
        if (head === 'relations' && !name && typeof value === 'string') value = parseGraph(value); // 资料页可以直接改 mermaid
        if (!name) { // 整张表：只把真有变化的行记成手改
            if (!Array.isArray(value)) throw bad(path);
            const next = table.rows(value), text = rows => new Map(rows.map(row => [nameKey(table.name(row)), row]));
            const old = text(before), now = text(next);
            for (const [key, row] of [...old, ...now]) if (JSON.stringify(old.get(key)) !== JSON.stringify(now.get(key))) touch(rowPath(head, row));
            dossier[head] = next;
            return done('opening');
        }
        const index = at(before, name, table.name), old = before[index];
        let row = value;
        if (head === 'worldExtra' && typeof value === 'string') row = { key: old?.key ?? name, text: value };
        if (head === 'cast' && typeof value === 'string') row = { name: old?.name ?? name, text: value };
        if (head === 'groups') row = field ? old && { ...old, [field]: value } : value && { name: old?.name ?? name, ...old, ...value };
        if (head === 'relations' && value) {
            const [a, b] = name.split('→');
            row = { a: old?.a ?? a, b: old?.b ?? b, ...value };
        }
        if (field && !old) throw bad(path);
        const [clean] = table.rows([row]);
        if (value && !clean && typeof value !== 'string') throw bad(path);
        if (index < 0) { if (clean) before.push(clean); }
        else before.splice(index, 1, ...(clean ? [clean] : []));
        // 建没建群是手机自己记的进度，不算用户改过群的内容
        if (!field) touch(rowPath(head, clean ?? old ?? { key: name, name, a: name.split('→')[0], b: name.split('→')[1] ?? '' }));
        return done('opening');
    }

    if (head === 'people' && name && field) {
        const inCard = field === 'core' || field === 'aliases';
        if (inCard) {
            let person = card.people[at(card.people, name, row => row.name)];
            if (!person) card.people.push(person = { name, aliases: [], core: '' });
            person[field] = value;
        } else {
            const key = Object.keys(dossier.people).find(known => nameKey(known) === nameKey(name)) ?? name;
            dossier.people[key] = { toUser: '', past: '', ...dossier.people[key], [field]: String(value ?? '') };
        }
        touch(personPath(name, field));
        return done(inCard ? 'card' : 'opening');
    }
    throw bad(path);
}
