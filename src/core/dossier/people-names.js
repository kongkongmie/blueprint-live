// 名字含别名认人：清洗结果写的可能是别名，合并前都换成资料里用的那个名字。
import { nameKey } from './schema.js';

/** 传入若干份 [{ name, aliases }]，前面的优先。返回 名字 → 本名；认不出、或两人都叫这个别名时原样返回。 */
export function nameFinder(...groups) {
    const main = new Map(), alias = new Map();
    for (const person of groups.flat()) {
        if (!person?.name) continue;
        // 后面又出现、本名写成了别名的，沿用前面的本名。两边只是别名相同（都叫「师父」）不算一个人。
        const known = main.get(nameKey(person.name)) ?? alias.get(nameKey(person.name))
            ?? (person.aliases ?? []).map(other => main.get(nameKey(other))).find(Boolean);
        const name = known ?? person.name;
        if (!main.has(nameKey(person.name)) && !known) main.set(nameKey(person.name), name);
        for (const other of [person.name, ...(person.aliases ?? [])]) {
            const key = nameKey(other);
            if (!alias.has(key)) alias.set(key, name);
            else if (alias.get(key) !== name) alias.set(key, null);
        }
    }
    return name => main.get(nameKey(name)) ?? alias.get(nameKey(name)) ?? name;
}
