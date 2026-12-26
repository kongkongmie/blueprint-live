// 联系人怎么称呼。昵称（字段仍叫 remark）只给用户看：界面一律用 shownName / nameBook；
// 写给模型的话、写进正文的话一律用 contact.name，不经过这里。纯函数，版式包经 src/apps/kit.js 引用。

const nickOf = c => String(c?.remark ?? '').trim();
const fold = text => String(text ?? '').toLowerCase();

/** 给用户看的名字：有昵称用昵称，没有就是本名。 */
export const shownName = c => nickOf(c) || c?.name || '';

/** 起了不一样的昵称时，小字写本名。 */
export const realNameLine = c => (shownName(c) === (c?.name ?? '') ? '' : `本名：${c.name}`);

/** 通讯录分组字母：跟建联系人时同一条规矩，只是起了昵称就按昵称算。 */
export const shownInitial = c => (nickOf(c) ? (/[A-Za-z]/.exec(nickOf(c))?.[0] ?? '#').toUpperCase() : c?.initial || '#');

/** 搜索：本名、昵称、别名都算。needle 传小写。 */
export const nameMatches = (c, needle) => [c?.name, c?.remark, ...(c?.aliases ?? [])].some(text => fold(text).includes(needle));

/**
 * 存档里只记了本名的地方（发言人、点赞名、纪事……）靠它换成昵称。
 * of(本名, 编号?)：编号认得出就按那个人；只凭本名时，同名几个人叫法不一就保持本名。
 */
export function nameBook(contacts) {
    const byId = new Map(), byName = new Map();
    for (const c of Object.values(contacts ?? {})) {
        if (!c?.name) continue;
        byId.set(c.id, c);
        byName.set(c.name, byName.has(c.name) && byName.get(c.name) !== shownName(c) ? c.name : shownName(c));
    }
    return {
        get: id => byId.get(id),
        of: (name, id) => (nickOf(byId.get(id)) || (byName.get(name) ?? name)),
    };
}

/** 一条聊天消息换成给用户看的叫法；没有要换的原样返回。不改存档，也别把结果拿去发请求。 */
export function shownMessage(msg, book) {
    if (!msg) return msg;
    const out = {};
    const speaker = msg.speaker && msg.from !== 'me' ? book.of(msg.speaker, msg.from) : msg.speaker;
    if (speaker !== msg.speaker) out.speaker = speaker;
    if (msg.kind === 'poke' && msg.target) {
        const target = book.of(msg.target);
        if (target !== msg.target) out.target = target;
    }
    if (msg.kind === 'system_note' && msg.text) {
        let text = msg.speaker && msg.text.startsWith(msg.speaker) ? speaker + msg.text.slice(msg.speaker.length) : msg.text;
        // 建群、拉人这类提示按编号换：people 记着话里提到了谁。
        for (const id of msg.people ?? []) {
            const c = book.get(id);
            if (c) text = text.replace(c.name, () => shownName(c));
        }
        if (text !== msg.text) out.text = text;
    }
    return Object.keys(out).length ? { ...msg, ...out } : msg;
}

/** 散场那条纪事开头写的是本名（它会进正文），给用户看时换掉。 */
export function shownRecord(record, book) {
    if (record?.source !== 'meet_recap') return record?.text ?? '';
    const c = book.get(record.knowerIds?.[0]);
    return c ? record.text.replace(`和${c.name}有关`, () => `和${shownName(c)}有关`) : record.text;
}
