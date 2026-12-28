// 资料里每一项的路径。touched 的键、更新前后对比的编号、updateDossier 的第一个参数都是它：
//   world  ifSetting  prior
//   worldExtra.词条  relations.甲→乙（有方向）  cast.名字  groups.群名
//   people.名字.core | aliases（卡层）  people.名字.toUser | past（本开局）
// 名字里带点也没关系，people 只认最后一个点后面的字段名。
import { castRows, groupRows, nameKey, relationRows, worldRows } from './schema.js';

export const TABLES = {
    worldExtra: { rows: worldRows, name: row => row.key },
    relations: { rows: relationRows, name: row => `${row.a}→${row.b}` },
    cast: { rows: castRows, name: row => row.name },
    groups: { rows: groupRows, name: row => row.name },
};
export const rowPath = (table, row) => `${table}.${TABLES[table].name(row)}`;
export const personPath = (name, field) => field ? `people.${name}.${field}` : `people.${name}`;
export const samePath = (a, b) => nameKey(a) === nameKey(b);
export const isTouched = (touched, path) => Object.keys(touched ?? {}).some(key => samePath(key, path));
export const untouch = (touched, path) => Object.fromEntries(Object.entries(touched).filter(([key]) => !samePath(key, path)));

export function parsePath(path) {
    const value = String(path ?? ''), dot = value.indexOf('.');
    if (dot < 0) return { head: value, name: '', field: '' };
    const head = value.slice(0, dot), rest = value.slice(dot + 1);
    const field = head === 'people' ? /\.(core|aliases|toUser|past)$/.exec(rest)?.[1] : head === 'groups' ? /\.(state)$/.exec(rest)?.[1] : '';
    return { head, name: field ? rest.slice(0, -field.length - 1) : rest, field: field ?? '' };
}
