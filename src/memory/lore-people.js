// 世界书里写着「姓名：…」「name: …」的人物条目（纯函数）。用来给没人设的联系人自动补人设，也给整理设定时找主要人物。
const NAME_LINE = /^([ \t]*)[-*+>#•·\s"'`【［[<{(]*(?:中文名|角色名|人物名|姓名|全名|本名|名字|full[ _-]?name|name)["'`*】］\]]*[ \t]*(?:[:：=]|[（(](?=["'「“]))[ \t]*(.+)$/i;
const NAME_TAG = /^([ \t]*)<(name|姓名|全名)>\s*([^<\n]+?)\s*<\/\2>/i;
const PERSON = /性别|年龄|岁|生日|身高|性格|外貌|长相|身份|职业|关系|种族|\b(?:gender|sex|age|personality|appearance|occupation|species|birthday|height|identity)\b/i;
const tidy = text => text.replace(/^[\s"'`*「『“【\[(（]+|[\s"'`*」』”】\])）,，;；。]+$/g, '').trim();

/** 「沈叙白（小白）/ Shen」→ { name:'沈叙白', aliases:['小白','Shen'] }；认不出返回 null。 */
export function readName(raw) {
    if (/\{\{|<\s*\/?user|<char/i.test(raw)) return null;
    const parts = String(raw).split(/[（()）/／、,，;；|｜\n]|\s{2,}|["”」]\s*\+\s*["“「]/).map(tidy).filter(Boolean);
    const fits = text => [...text].length <= 24 && !/^\d+$/.test(text);
    const [name, ...rest] = parts;
    if (!name || !fits(name) || /[:：]/.test(name) || /^(?:未知|无|待定|unknown|none|n\/a)$/i.test(name)) return null;
    return { name, aliases: [...new Set(rest)].filter(text => fits(text) && text !== name && [...text].length <= 12 && !/\d/.test(text)) };
}

/** 一条世界书条目里写了哪些人。只有一个人就整条都是 TA 的；并排写了几个就各切各的。 */
export function peopleInEntry(entry) {
    const content = String(entry?.content ?? '');
    const lines = content.split('\n');
    const found = [];
    lines.forEach((line, at) => {
        const hit = NAME_TAG.exec(line.trimEnd()), plain = hit ? null : NAME_LINE.exec(line.trimEnd());
        const who = readName(hit?.[3] ?? plain?.[2] ?? '{{');
        if (who) found.push({ ...who, at, indent: (hit ?? plain)[1].length });
    });
    if (!found.length) return [];
    // 缩进更深的「name」多半是父母、宠物、住处，不是另一位主角
    const top = Math.min(...found.map(f => f.indent));
    const mains = found.filter((f, i) => f.indent === top && found.findIndex(o => o.name === f.name && o.indent === top) === i);
    const source = { book: String(entry.book ?? ''), uid: String(entry.uid ?? ''), title: String(entry.title ?? '') };
    if (mains.length === 1) return [{ name: mains[0].name, aliases: mains[0].aliases, text: content, source }];
    return mains.map(({ name, aliases, at }, i) => ({ name, aliases, source, text: lines.slice(at, mains[i + 1]?.at).join('\n').trim() }));
}

export const lorePeople = entries => entries.filter(e => e && !e.disabled).flatMap(peopleInEntry);
/** 看着像人物的才算；「name: 旧书店」这种地点条目不要。 */
export const looksLikePerson = person => PERSON.test(person.text);

/** 按名字（含备注、别名）找 TA 的那几条，拼成一份人设。 */
export function loreProfile(people, names) {
    const wanted = new Set(names.map(n => String(n ?? '').trim()).filter(Boolean));
    const mine = people.filter(p => wanted.has(p.name) || p.aliases.some(a => wanted.has(a)));
    if (!mine.length) return null;
    const text = [...new Set(mine.map(p => p.text))].join('\n\n');
    return { text, sources: mine.map(p => ({ type: 'lore', ...p.source })) };
}

/** 整理设定时模型交的「主要人物」：一行一位，名字｜身份｜样子。 */
export function parsePeople(block) {
    return String(block ?? '').split('\n').map(line => line.replace(/^\s*(?:[-*+•·]|\d+[.、)])\s*/, '').split(/[｜|]/).map(tidy)).flatMap(([name, brief = '', ...persona]) => {
        const who = readName(name || '{{');
        return who && brief ? [{ name: who.name, aliases: who.aliases, brief: brief.slice(0, 60), text: persona.join('，').slice(0, 1200) }] : [];
    }).slice(0, 20);
}
