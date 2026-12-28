import { readFloor, replayFloors, isGreetingRow, isRecordRow } from '../../storage/floor-replay.js';
import { knownMessage } from '../../core/bond/state.js';
import { hashText, parseMeowFM } from '../context-reader.js';
import { describeTranscript } from '../message-format.js';
import { agreementNotes } from '../../core/floor-agreements.js';
import { feedNotes } from '../../core/floor-feed.js';
import { peekNotes } from '../../core/floor-peek.js';
import { richSentence, settlementNotes } from '../rich-sentence.js';
import { estimateTokens as cost } from '../request.js';

export function limits(raw = {}) {
    const n = (key, fallback, min, max) => {
        const v = raw?.[key];
        return /^\d+$/.test(String(v)) ? Math.min(max, Math.max(min, Number(v))) : fallback;
    };
    const total = n('total', 5000, 500, 50000);
    const recent = n('recent', 2000, 0, total - 300);
    return { total, recent, long: total - recent, floors: n('floors', 3, 0, 30),
        small: n('small', 2000, 200, 20000), large: n('large', 10000, 500, 100000) };
}

export const clean = s => String(s ?? '').replace(/(?:https?:\/\/|data:|blob:)\S+/gi, '〔链接〕')
    .replace(/[<>{}]/g, c => '＜＞｛｝'['<>{}'.indexOf(c)]).replace(/\s+/g,' ').trim();

export function project(rows, user = '用户', beforeReply) {
    const floors = new Map(), seen = new Set();
    rows.forEach((row, index) => {
        if (!row || row.is_system || row.is_user || isGreetingRow(row) || isRecordRow(row)
            || row.extra?.type === 'narrator' || (!row.mes?.trim() && !readFloor(row)) || (!index && !readFloor(row) && !parseMeowFM(row.mes))) return;
        const serial = parseMeowFM(row.mes)?.serial;
        const label = String(/^\d{1,9}$/.test(serial) && +serial ? serial : floors.size + 1).padStart(3,'0');
        const data = readFloor(row);
        floors.set(index, { index, label, row, origin: data && hashText(row.mes?.replace(/<meow_FM\b[^>]*>[\s\S]*?<\/meow_FM>/gi,''),Infinity), lines: [], records: Array.isArray(data?.plot) ? data.plot : [],
            replies: new Map(data?.entries.map(e => [e.id, e.selectedReplyId])) });
    });
    const { messages, events } = replayFloors(rows, { limit: 0, beforeReply });
    function push(m, text, scope, key) {
        const f = floors.get(m.floorIndex);
        if (!f || !text || seen.has(key)) return;
        seen.add(key);
        const readers = scope === 'private' && !m.byUser ? [m.threadId] : scope === 'group' ? m.plotMembers ?? [] : [];
        const room = clean(m.threadName || m.storyIdentity || '未署名会话');
        const header = scope === 'group' ? '群聊｜' + room + '｜' + (clean(m.plotRoster) || '仅当时成员，勿默认用户知情')
            : scope === 'private' ? '私聊｜' + (m.byUser ? '代发' : clean(user)) + '、' + room
            : scope === 'public' ? '公开' : '状态｜按实际知情范围';
        const line = '[' + header + ']\n' + text;
        // 用源记录身份和全文指纹核对补丁。存档不再抄一遍原文，楼号也不参与匹配。
        const id = JSON.stringify([f.row.send_date, f.row.swipe_id ?? 0, f.origin, m.entryId, f.replies.get(m.entryId),
            key, readers, m.threadId, scope, m.byUser, text.length, hashText(text,Infinity)]);
        f.lines.push({ id, line, readers, message:m.id, thread: m.threadId, entry:m.entryId, tokens: cost(line) });
    }
    for (const m of messages) {
        const scope = m.visibility ?? 'private';
        if (knownMessage(m) && m.kind === 'system_note' && m.targetId === m.threadId && m.visibility === 'group') {
            push(m,clean('群聊｜' + m.threadName + '｜' + m.text),'state',m.id);
        }
        if (!knownMessage(m) || !['group','private','public'].includes(scope)
            || ['retracted','inner_voice','sep','system_note'].includes(m.kind) || m.failed || m.unsent || ['failed','pending'].includes(m.deliveryState)) continue;
        const rich = richSentence(m,user);
        const body = clean(rich || describeTranscript(m));
        const ref = m.storyImportRef;
        const speaker = clean(m.speaker || m.senderName || (m.from === 'me' ? user : m.threadName || '角色'));
        if (body) push(m, (m.byUser ? '用户拿对方手机代发·' : '') + speaker + (rich ? '' : '：') + body,
            scope, ref ? JSON.stringify([ref.chatId,ref.floor,ref.swipeId ?? 0,ref.lineIndex]) : m.id);
    }
    for (const e of events) if (e.summary) push(e,clean(e.summary),'state','event:' + e.id);
    const all = [...floors.values()];
    for (const index of new Set(events.map(e => e.floorIndex))) {
        const replay = { events, messages };
        for (const fn of [agreementNotes, feedNotes, peekNotes, settlementNotes]) {
            for (const [i,note] of fn(replay,index).entries()) {
                const source = events.filter(e => e.floorIndex === index && (fn === feedNotes ? e.feed
                    : fn === peekNotes ? e.peek : fn === settlementNotes ? e.settle : e.agreement))[i];
                push(source ?? {floorIndex:index},clean(note),'state',JSON.stringify([source?.id,fn.name,i,hashText(note,Infinity)]));
            }
        }
    }
    const parts = [];
    for (const f of all) {
        const order = new Map([...f.replies.keys()].map((id,i) => [id,i]));
        f.lines.sort((a,b) => (order.get(a.entry) ?? Infinity) - (order.get(b.entry) ?? Infinity));
        f.parts = [];
        let start = 0;
        while (start < f.lines.length) {
            const record = f.records.findLast(r => r?.kind === 'phone' && Array.isArray(r.ids) && r.ids.length
                && r.ids.every((id,i) => f.lines[start+i]?.id === id));
            if (!record) break;
            const part = { ...record, floor: f, start, end: start + record.ids.length };
            parts.push(part);
            f.parts.push(part);
            start = part.end;
        }
        f.tail = f.lines.slice(start);
    }
    const books = all.flatMap(f => f.records).filter(r => r?.kind === 'phone_summary' && Array.isArray(r.ids) && r.ids.length
        && r.ids.every((id,i) => parts[i]?.revision === id));
    const book = books.sort((a,b) => a.ids.length - b.ids.length).at(-1);
    const pending = parts.slice(book?.ids.length ?? 0);
    return { all, parts, pending, book };
}

export const tokens = lines => lines.reduce((n,l) => n + l.tokens,0);
export const wrap = (tag,text) => text ? '<' + tag + '>\n' + text + '\n</' + tag + '>' : '';
export function compose(view, config) {
    const { all, pending, book } = view;
    const blocks = new Map(), phones = new Map(), selected = new Map();
    let summary = wrap('phone_summary',book?.text);
    const pendingSet = new Set(pending);
    for (const f of all) {
        const phone = wrap('phone' + f.label, f.parts.filter(p => pendingSet.has(p)).map(p => p.text).filter(Boolean).join('\n'));
        if (phone) {
            blocks.set(f,phone);
            phones.set(f,phone);
        }
    }
    const join = () => [summary,...all.map(f => blocks.get(f))].filter(Boolean).join('\n');
    const long = cost(join()), overflow = long > config.total;
    if (overflow) {
        // 大段长期记忆不能截断时，明确告警并保住尚未小结的原文。
        blocks.clear();
        phones.clear();
        summary = '';
    }
    const included = overflow ? 0 : long;
    let used = included, count = 0, pressure = false;
    function put(f, line, limit) {
        const old = blocks.get(f) || '';
        const raw = selected.get(f) || '';
        const header = line.split('\n')[0];
        const next = [line,raw.startsWith(header+'\n') ? raw.slice(header.length+1) : raw].filter(Boolean).join('\n');
        const block = [phones.get(f),wrap('live' + f.label,next)].filter(Boolean).join('\n');
        const delta = cost(block + '\n') - (old ? cost(old + '\n') : 0);
        if (used + delta > limit) return false;
        selected.set(f,next);
        blocks.set(f,block);
        used += delta;
        count++;
        return true;
    }
    // 未覆盖原文单独保底，允许借用总预算余量。已覆盖原文才受近期楼数限制。
    const enabled = config.floors > 0 && config.recent > 0;
    const newest = [...all].reverse();
    if (enabled) outer: for (const f of newest) {
        for (const l of [...f.tail].reverse()) {
            if (put(f,l.line,config.total)) continue;
            pressure = true;
            const header = l.line.split('\n')[0];
            const split = l.line.indexOf('：',header.length);
            const start = split < 0 ? header.length + 1 : split + 1;
            const chars = Array.from(l.line.slice(start));
            const prefix = l.line.slice(0,start) + '〔节选〕…';
            let n = Math.min(chars.length,config.total-used);
            while (n > 0 && !put(f,prefix + chars.slice(-n).join(''),config.total)) n -= 16;
            break outer;
        }
    }
    const tailEnd = cost(join());
    if (enabled && !overflow && !pressure) outer: for (const f of newest.slice(0,config.floors)) {
        for (const l of f.lines.slice(0,f.lines.length-f.tail.length).reverse()) {
            const limit = Math.min(config.total,long+config.recent);
            if (!put(f,l.line,limit)) {
                if (count === 0) {
                    const start = l.line.indexOf('：',l.line.indexOf('\n')) + 1 || l.line.indexOf('\n') + 1;
                    const chars = Array.from(l.line.slice(start));
                    const prefix = l.line.slice(0,start) + '〔节选〕…';
                    for (let n = Math.min(chars.length,limit-used); n > 0; n -= 16) {
                        if (put(f,prefix + chars.slice(-n).join(''),limit)) break;
                    }
                }
                break outer;
            }
        }
    }
    const text = join();
    const zones = { summary:cost(summary), phone:included-cost(summary), tail:tailEnd-included, recent:cost(text)-tailEnd };
    return { blocks, summary, long, overflow, pressure, zones, text, tokens: cost(text), count,
        omitted: all.reduce((n,f) => n + f.lines.length,0) - count, budget: config.total };
}
