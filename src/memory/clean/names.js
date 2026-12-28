// 名字核对：把别处写的称呼统一成本名；关系图、总览里出现而联系人里没有的，用原文补进来。纯函数。
import { readName } from '../lore-people.js';
import { nameKey, programPeople } from './people.js';
import { takeSegments } from './segments.js';

const MAX_BORROWED = 1200;
const PLOT = /^(?:story_|(?:char_)?(?:first_mes|mes_example)$)/;
const namesOf = row => [row.name, ...(row.aliases ?? [])].map(nameKey);

/** 返回 称呼 → 本名；「既白」认得出是「沈既白」。用户写「用户」，认不出的原样留着，占位返回空。 */
export function nameCaller(everyone, isUser) {
    return raw => {
        const name = String(raw ?? '').replace(/^@/, '').trim(), key = nameKey(name);
        if (isUser(name)) return '用户';
        const exact = everyone.find(row => nameKey(row.name) === key) ?? everyone.find(row => namesOf(row).includes(key));
        if (exact) return exact.name;
        const short = [...key].length > 1 ? everyone.filter(row => nameKey(row.name).endsWith(key) || row.name.split(/[·・.\s]/).some(part => nameKey(part) === key)) : [];
        return short.length === 1 ? short[0].name : readName(name || '{{')?.name ?? '';
    };
}

/** mentions：名字 → 总览里那句话。档案里根本没提过的名字不加，那多半是模型自己起的。 */
export function peopleMentioned(mentions, { people, known, segments, sources, isOut, warnings }) {
    const has = new Set([...people, ...known].flatMap(namesOf)), found = programPeople(sources), out = [];
    for (const [name, brief] of mentions) {
        const key = nameKey(name);
        if (!key || isOut(name) || has.has(key)) continue;
        has.add(key);
        const about = segments.filter(segment => nameKey(segment.raw).includes(key));
        if (!about.length) { warnings.push(`档案里没有提到「${name}」，没有加进名单`); continue; }
        const own = found.filter(row => namesOf(row).includes(key));
        const setting = about.filter(segment => !PLOT.test(sources[segment.source]?.source?.type ?? ''));
        const ids = [];
        let size = 0;
        for (const segment of setting.length ? setting : about) if ((size += segment.raw.length) <= MAX_BORROWED || !ids.length) ids.push(segment.id);
        out.push({ name, aliases: [...new Set(own.flatMap(row => row.aliases))], core: [...new Set(own.map(row => row.text.trim()))].join('\n\n') || takeSegments(segments, ids), toUser: '', past: '', brief });
        warnings.push(`联系人里漏了「${name}」，用原文补上了`);
    }
    return out;
}
