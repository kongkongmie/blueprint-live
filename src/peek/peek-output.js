// 读模型写回来的手机内容。漏行、少格、写歪了都尽量认；一行认不出就丢那一行，不连累别的。
import { isBlankNote, stripThinking, tokenize } from '../memory/output-protocol.js';
import { splitBooks } from './peek-books.js';

const fields = line => String(line ?? '').split(/[｜|]/).map(part => part.trim());
const clip = (text, size) => Array.from(String(text ?? '').replace(/\s+/g, ' ').trim()).slice(0, size).join('');
const unwrap = text => String(text ?? '').trim().replace(/^[「“"](.*)[」”"]$/s, '$1').trim();
const nothing = line => isBlankNote(line) || /^(?:没有新的|空空的|暂无新内容)[。.]?$/.test(line) || /^(?:（[^）]*）|\([^)]*\))$/.test(line);

/** 截断时最后一行多半是半句，不要。 */
function lines(raw, truncated) {
    const tokens = tokenize(stripThinking(raw), 'peek');
    return truncated ? tokens.slice(0, -1) : tokens;
}

/** 备忘录两本分开读，每一行带上是哪一本的。 */
function bookLines(raw, truncated) {
    const tokens = splitBooks(stripThinking(raw)).flatMap(({ secret, text }) => tokenize(text, 'peek').map(token => ({ ...token, secret })));
    return truncated ? tokens.slice(0, -1) : tokens;
}

/** 进门那一次。没写出来的项不出现在结果里。 */
export function parseVisit(raw, { truncated = false } = {}) {
    const out = { people: [], extras: [], notices: [] };
    for (const { keyword, body } of lines(raw, truncated)) {
        const text = unwrap(body);
        if (!text || nothing(text)) continue;
        const [a, b, c, d] = fields(body);
        if (keyword === '来由') out.scene = clip(text, 120);
        else if (keyword === '壁纸') out.wallpaper = clip(text, 60);
        else if (keyword === '备注') out.remark = clip(text, 30);
        else if (keyword === '惦记') out.lead = clip(text, 160);
        else if (keyword === '草稿') out.draft = clip(text, 200);
        else if (keyword === '停在') out.stop = b ? { app: clip(a, 20), text: clip(b, 80) } : { app: '', text: clip(a, 80) };
        else if (keyword === '通知' && b) out.notices.push(c ? { app: clip(a, 20), from: clip(b, 30), text: clip(c, 120), time: clip(d, 20) }
            : { app: clip(a, 20), from: '', text: clip(b, 120), time: '' });
        else if (keyword === '常联系' && a) out.people.push({ name: clip(a, 20), who: clip(b, 40), remark: clip(c, 30) });
        else if (keyword === '专属' && a) out.extras.push({ name: clip(a, 12), form: c ? b : '', about: clip(c ?? b, 80) });
    }
    out.notices = out.notices.slice(0, 6);
    out.people = out.people.slice(0, 8);
    out.extras = out.extras.slice(0, 2);
    out.ok = !!(out.scene || out.lead || out.notices.length);
    return out;
}

const ROWS = {
    list: ([text, note, time]) => text && { text: clip(text, 160), note: clip(note, 120), time: clip(time, 20) },
    notes: ([title, ...rest]) => title && { title: clip(rest.length ? title : '', 40), text: clip(rest.length ? rest.join('　') : title, 400) },
    photos: ([desc, time, hidden]) => desc && time != null && { desc: clip(desc, 160), time: clip(time, 20), hidden: /隐藏/.test(hidden ?? '') },
    timeline: ([time, text, place]) => text && { time: clip(time, 20), text: clip(text, 160), place: clip(place, 40) },
};
// 聊天和条目里也可能出现「备注：…」这样的原话，除了三个动作，其余都还原成普通一行。
const whole = ({ keyword, args, body }) => keyword ? [keyword, args].filter(Boolean).join(' ') + (body ? '：' + body : '') : body;

/** 点开一个 App。rows 是新添的；续写、划掉指着已有的编号。empty = 模型明说没有新的。books = 备忘录分两本。 */
export function parsePage(raw, form, { truncated = false, books = false } = {}) {
    const out = { rows: [], adds: [], done: [], empty: false };
    let chat = null;
    for (const token of books ? bookLines(raw, truncated) : lines(raw, truncated)) {
        const number = Number(/^\d+/.exec(token.args)?.[0]), own = token.secret && { secret: true };
        if (form === 'notes' && token.keyword === '续写' && number && token.body) { out.adds.push({ number, text: clip(token.body, 200), ...own }); continue; }
        if (form === 'notes' && token.keyword === '划掉' && number) { out.done.push(number); continue; }
        if (token.keyword === '##') {
            const [name, ...flags] = fields(token.args);
            const unread = Number(/未读\s*(\d+)/.exec(flags.join(' '))?.[1] ?? 0);
            chat = form === 'messages' && name ? { name: clip(name, 30), unread: Math.min(99, unread), lines: [] } : null;
            if (chat) out.rows.push(chat);
            continue;
        }
        const line = whole(token).replace(/^[-*•·]\s+/, '').trim();
        if (!line) continue;
        if (nothing(line)) { out.empty = true; continue; }
        if (form === 'messages') {
            const said = /^([^:：｜|]{1,24})[:：]\s*(\S.*)$/.exec(line);
            if (chat && said) chat.lines.push({ from: said[1].trim(), text: clip(said[2], 300) });
            continue;
        }
        const row = ROWS[form]?.(fields(line));
        if (row) out.rows.push({ ...row, ...own });
    }
    if (form === 'messages') out.rows = out.rows.filter(row => row.lines.length);
    out.ok = out.empty || !!(out.rows.length || out.adds.length || out.done.length);
    return out;
}
