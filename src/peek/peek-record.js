// 一部手机的存档，全是纯函数：进门、翻开一页、你动过的手，都是在这份记录上添东西。
//   { seq, at, visits, place, mark, scene, wallpaper, remark: { text, by, was }, lead, draft: { text, sent }, stop: { app, text },
//     leads, spots, people, extras: [{ key, name, form, about }], notices, pages: { [App]: { at, visit, rows } },
//     seen: [这趟翻开过的 App，藏起来的那本另记一个], read: [这趟点开过的会话], traces: [{ id, kind: unread|sent|remark|note, text, at, told }] }
// 每条内容的 id 是「r + 编号」，给模型看的就是这个编号。visit 记着是哪一趟添的，界面靠它标出新的。
import { bookName, keepBooks } from './peek-books.js';
import { appNamed, appOf, extraForm, KEEP, sameName } from './peek-apps.js';

const HOUR = 3600_000;
const REMEMBER = 5;
export const FRESH_FOR = 3 * HOUR;
export const TALKED = 8;

const emptyRecord = () => ({ seq: 0, at: 0, visits: 0, place: '', mark: 0, scene: '', wallpaper: '', remark: { text: '', by: 'ta' }, lead: '',
    draft: null, stop: null, leads: [], spots: [], people: [], extras: [], notices: [], pages: {}, seen: [], read: [], traces: [] });
const nextId = record => 'r' + ++record.seq;
const recent = (list, value) => [...list.filter(item => item !== value), value].filter(Boolean).slice(-REMEMBER);

/** 要不要再写一次「现在的样子」：过了几个钟头、又聊了不少、正文往前走了，或者 TA 已经发现你动过手。 */
export function isStale(record, { now, talked, place }) {
    if (!record || record.place !== place) return true;
    return !place && now - record.at >= FRESH_FOR || talked - record.mark >= TALKED || talked < record.mark
        || record.traces.some(trace => trace.told && trace.kind !== 'unread');
}

/** 挑一个最近没用过的「停在哪」。 */
export function pickSpot(record, spots, random) {
    const used = new Set((record?.spots ?? []).slice(-Math.min(REMEMBER, spots.length - 1)));
    const left = spots.filter(spot => !used.has(spot));
    return left[Math.floor(random() * left.length)] ?? '';
}

export function applyVisit(previous, parsed, { now, place, talked, spot }) {
    const record = structuredClone(previous ?? emptyRecord());
    Object.assign(record, { at: now, place, mark: talked, visits: record.visits + 1, seen: [], read: [] });
    if (!previous) {
        record.people = parsed.people;
        record.extras = parsed.extras.map((app, i) => ({ key: 'x' + (i + 1), name: app.name, form: extraForm(app.form), about: app.about }));
    }
    record.scene = parsed.scene ?? '';
    if (parsed.wallpaper) record.wallpaper = parsed.wallpaper;
    if (parsed.remark && parsed.remark !== record.remark.text) {
        record.remark = { text: parsed.remark, by: 'ta', ...(record.remark.text && { was: record.remark }) };
        delete record.remark.was?.was;
    }
    record.lead = parsed.lead ?? '';
    record.leads = recent(record.leads, record.lead);
    record.spots = recent(record.spots, spot);
    record.draft = parsed.draft ? { text: parsed.draft, sent: false } : null;
    record.notices = parsed.notices.map(item => ({ ...item, key: appNamed(record, item.app) }));
    record.stop = parsed.stop ? { ...parsed.stop, key: appNamed(record, parsed.stop.app) } : null;
    // TA 已经在这趟里回应过的痕迹不再重复；还没来得及发现的留着。
    record.traces = record.traces.filter(trace => !trace.told);
    return record;
}

const keepNew = (rows, limit, atTop) => (atTop ? rows.slice(0, limit) : rows.slice(-limit));

function addThreads(record, page, rows, others) {
    for (const row of rows.filter(row => others(row.name))) {
        let thread = page.rows.find(item => sameName(item.name, row.name));
        if (!thread) {
            thread = { id: nextId(record), name: row.name, lines: [], unread: 0 };
            page.rows.push(thread);
        }
        thread.visit = record.visits;
        thread.unread = row.unread;
        thread.lines = keepNew([...thread.lines, ...row.lines.map(line => ({ id: nextId(record), ...line, visit: record.visits }))], KEEP.lines);
    }
    // 刚有动静的会话排在前面。
    page.rows = page.rows.sort((a, b) => b.visit - a.visit).slice(0, KEEP.messages);
}

/** others(name)：这个会话是不是别人的。冒写的「你和 TA」不收。 */
export function applyPage(previous, key, parsed, { now, others = () => true }) {
    const record = structuredClone(previous), { form } = appOf(record, key);
    const page = record.pages[key] ??= { at: now, visit: 0, rows: [] };
    page.at = now;
    page.visit = record.visits;
    if (form === 'messages') addThreads(record, page, parsed.rows, others);
    else {
        const rows = [...parsed.rows];
        for (const { number, text, secret } of parsed.adds) {
            const row = page.rows.find(item => item.id === 'r' + number);
            // 藏起来的话接错了编号，也不能落进平常那本，另起一条。
            if (secret && !row?.secret) rows.push({ title: '', text, secret });
            else if (row) { (row.adds ??= []).push({ id: nextId(record), text, by: 'ta', visit: record.visits }); row.visit = record.visits; }
        }
        for (const number of parsed.done) {
            const row = page.rows.find(item => item.id === 'r' + number);
            if (row) { row.done = true; row.visit = record.visits; }
        }
        const added = rows.map(row => ({ id: nextId(record), ...row, visit: record.visits }));
        page.rows = form === 'timeline' ? keepNew([...page.rows, ...added], KEEP[form])
            : form === 'notes' ? keepBooks([...added, ...page.rows], KEEP[form]) : keepNew([...added, ...page.rows], KEEP[form], true);
    }
    return markSeen(record, key);
}

export function markSeen(record, key) {
    if (!record.seen.includes(key)) record.seen.push(key);
    return record;
}

function leave(record, kind, text, now, extra) {
    record.traces.push({ id: nextId(record), kind, text, at: now, told: false, ...extra });
    record.traces = record.traces.slice(-12);
}

/** 点开一个会话。有未读的，红点就没了。 */
export function readThread(record, id, now) {
    const thread = record.pages.messages?.rows.find(row => row.id === id);
    if (!thread || record.read.includes(id) && !thread.unread) return false;
    if (!record.read.includes(id)) record.read.push(id);
    if (thread.unread) {
        thread.unread = 0;
        leave(record, 'unread', thread.name, now);
    }
    return true;
}

export function markDraftSent(record, now) {
    if (!record.draft || record.draft.sent) return '';
    record.draft.sent = true;
    leave(record, 'sent', record.draft.text, now);
    return record.draft.text;
}

export function changeRemark(record, text, now) {
    const { was: _older, ...was } = record.remark;
    record.remark = { text, by: 'me', was: was.by === 'me' ? _older ?? was : was };
    record.traces = record.traces.filter(trace => trace.kind !== 'remark' || trace.told); // 没被发现之前改几次都只算最后一次
    leave(record, 'remark', text, now);
}

export function addNoteLine(record, id, text, now) {
    const row = Object.values(record.pages).flatMap(page => page.rows).find(item => item.id === id && 'title' in item);
    if (!row) return null;
    (row.adds ??= []).push({ id: nextId(record), text, by: 'me', visit: record.visits });
    row.adds = row.adds.slice(-8);
    leave(record, 'note', text, now, { where: row.title || row.text.slice(0, 12), ...(row.secret && { secret: true }) });
    return row;
}

/** 按编号找一条内容，截成卡片。 */
export function cardOf(record, ref) {
    if (ref === 'draft') return record.draft && { app: '聊天草稿', text: record.draft.text };
    if (ref === 'remark') return record.remark.text && { app: '给你的备注', text: record.remark.text };
    for (const [key, page] of Object.entries(record.pages)) {
        const app = appOf(record, key);
        for (const row of page.rows) {
            const line = row.lines?.find(item => item.id === ref);
            if (line) return { app: `和${row.name}的聊天`, text: `${line.from}：${line.text}` };
            if (row.id === ref && !row.lines) return { app: bookName(row, app.name), text: rowText(row) };
        }
    }
    return null;
}

export const rowText = row => [row.time && row.place != null ? row.time : '', row.title, row.text ?? row.desc, row.note, row.place,
    ...(row.adds ?? []).map(add => add.text)].filter(Boolean).join('　');
