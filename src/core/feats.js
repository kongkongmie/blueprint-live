import { knownMessage } from './bond/state.js';
// 手机成就：事情发生时顺手记一笔，够数了就拿到。名单在 feat-list.js。
// 账本 settings.feats 只有次数和日期：
//   { counts: { 项: 次数 }, people: { 联系人指纹: { n, last, cleared } }, lastDay, got: { 编号: 日期 }, fresh: [还没告诉主脑的], worn }
// 只加不减，不设定时器、不发请求；只读聊天和正文，不改它们。日期为空表示「有账本之前就做到了」。
import { shownName } from './names.js';
import { resolveZoneParts } from '../realtime/clocks.js';
import { sha256 } from './account.js';
import { FEATS, GROUPS } from './feat-list.js';
import { LiveError } from './errors.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SILENT = new Set(['sep', 'system_note', 'call', 'stay']);
const FRESH_DAYS = 2;       // 隔太久就不算「刚拿到」，不再跟主脑提
const SITTING = 6 * 3600_000; // 隔这么久没说话，再开口就算新起一个话头
const CIRCLE = 20;
// 奖杯柜的名单（公开库 kkm-trophies）按这些名字取数，改名等于让用户的奖杯停住。
const TALLY = ['circle', 'closest', 'sent', 'night', 'letter', 'postcard', 'stay', 'diary', 'morning', 'meet', 'kept', 'peek', 'gift', 'reunion', 'days'];
const byId = new Map(FEATS.map(feat => [feat.id, feat]));
const plain = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const whole = value => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
const date = value => (DATE.test(value) ? value : '');
const daysApart = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400_000);

const prints = new Map();
/** 联系人编号里可能带着名字，账本只存指纹。 */
export function personKey(id) {
    if (!prints.has(id)) prints.set(id, sha256(String(id)).slice(0, 12));
    return prints.get(id);
}

/** 备份和存档里读来的账本：只留认得的形状。 */
export function normalizeFeats(raw) {
    const from = plain(raw);
    const pick = (value, keep) => Object.fromEntries(Object.entries(plain(value)).flatMap(([key, item]) => {
        const kept = /^[\w-]{1,40}$/.test(key) ? keep(item, key) : null;
        return kept == null ? [] : [[key, kept]];
    }));
    return {
        counts: pick(from.counts, n => whole(n) || null),
        people: pick(from.people, p => ({ n: whole(plain(p).n), last: date(p?.last), ...(p?.cleared === true && { cleared: true }) })),
        lastDay: date(from.lastDay),
        got: pick(from.got, day => (typeof day === 'string' ? date(day) : null)),
        fresh: (Array.isArray(from.fresh) ? from.fresh : []).filter(id => byId.has(id)),
        worn: byId.has(from.worn) ? from.worn : '',
    };
}

/** 导入备份时联系人换了编号，来往条数跟着搬。pairs = [[旧编号, 新编号]] */
export function moveFeats(raw, pairs) {
    const feats = normalizeFeats(raw);
    for (const [from, to] of pairs) {
        const old = personKey(from);
        if (from === to || !feats.people[old]) continue;
        feats.people[personKey(to)] = feats.people[old];
        delete feats.people[old];
    }
    return feats;
}

const add = (feats, key, n = 1) => { feats.counts[key] = (feats.counts[key] ?? 0) + n; };
function amount(feats, key) {
    const people = Object.values(feats.people);
    if (key === 'closest') return people.reduce((max, p) => Math.max(max, p.n), 0);
    if (key === 'circle') return people.filter(p => p.n >= CIRCLE).length;
    return feats.counts[key] ?? 0;
}

/** 数一条消息。person 为空 = 群或主脑，只计你发出的，不计某个人的来往。 */
function countMessage(feats, msg, { person, brain, story, perspective, day, hour }) {
    const undone = msg.kind === 'retracted';
    if (SILENT.has(msg.kind) || (undone && msg.from !== 'me')) return;
    if (msg.from === 'me') {
        add(feats, 'sent');
        if (brain) add(feats, 'brain');
        if (['image', 'sticker', 'poke'].includes(msg.kind)) add(feats, msg.kind);
        if (['redpacket', 'transfer'].includes(msg.kind)) add(feats, 'gift');
        if (hour === 3 || hour === 4) add(feats, 'night');
    } else {
        if (feats.counts.sent) add(feats, 'reply');
    }
    if (!person) return;
    const entry = feats.people[person] ??= { n: 0, last: '' };
    entry.n++;
    if (perspective) add(feats, 'mind');
    if (msg.from !== 'me') return;
    if (entry.last && daysApart(entry.last, day) >= 30) add(feats, 'reunion');
    if (entry.cleared) { add(feats, 'again'); delete entry.cleared; }
    entry.last = day;
}

/** 够数的记上日期，返回新拿到的编号。 */
function award(feats, day) {
    const won = FEATS.filter(feat => !Object.hasOwn(feats.got, feat.id) && amount(feats, feat.count) >= feat.goal);
    for (const { id } of won) feats.got[id] = day;
    return won.map(feat => feat.id);
}

const isGroup = (phone, id, thread) => thread.kind === 'group' || !!phone.groups?.[id];
const isMine = author => author?.kind === 'me' || (author?.kind === 'alt' && author.key === 'me');

/** 有账本之前的事，能从现有聊天里数出来的补一次。归档里分不清谁说的，按这段聊天现有的比例估。 */
function countPast(settings, zoneOf) {
    const feats = normalizeFeats();
    const days = new Set();
    const phones = [[settings.phone, null, true], [settings.brain, { meets: settings.brain?.offline?.meets, chat: settings.brain?.chat }, false], ...Object.values(settings.lives ?? {}).map(life => [life.phone, life, false])];
    for (const [phone, life, story] of phones) {
        for (const [id, current] of Object.entries(phone?.threads ?? {})) {
            const contact = phone.contacts?.[id];
            const branches = (phone.chatBranches?.[id]?.list ?? []).map(branch => branch.thread);
            const all = new Map([current, ...branches].flatMap(thread => thread?.hotMessages ?? []).filter(knownMessage).map(msg => [msg.id, msg]));
            const person = contact && !contact.isBrain && !isGroup(phone, id, current) ? personKey(id) : '';
            let mine = 0;
            for (const msg of [...all.values()].sort((a, b) => a.createdAt - b.createdAt)) {
                if (msg.origin && msg.origin !== 'live' || !Number.isFinite(msg.createdAt)) continue;
                const { dateStr: day, hour } = zoneOf(msg.createdAt);
                countMessage(feats, msg, { person, brain: !!contact?.isBrain, story, day, hour });
                if (!story && msg.from !== 'me' && msg.kind === 'redpacket' && msg.status === 'accepted') add(feats, 'packet');
                if (msg.from !== 'me') continue;
                mine++;
                days.add(day);
                if (msg.kind === 'retracted') add(feats, 'retract');
            }
            const shards = new Map([current, ...branches].flatMap(thread => thread?.archiveShards ?? []).map(shard => [shard.fileRef, whole(shard.count)]));
            const stored = [...shards.values()].reduce((sum, n) => sum + n, 0);
            if (!stored) continue;
            const sent = Math.round(stored * (all.size ? mine / all.size : 0.5));
            if (sent) add(feats, 'sent', sent);
            if (person) (feats.people[person] ??= { n: 0, last: '' }).n += stored;
        }
        const kept = (phone?.agreements ?? []).filter(item => item.state === 'fulfilled').length;
        const peeked = Object.values(phone?.contacts ?? {}).filter(contact => Object.keys(contact.peek ?? {}).length).length;
        const meets = Object.values(life?.meets ?? {}).filter(meet => meet.segments?.length).length;
        const feed = life?.chat?.feed;
        const posts = feed?.posts ?? [];
        const found = {
            kept, peek: peeked, meet: meets, moment: posts.filter(post => post.app === 'moments' && isMine(post.author)).length,
            comment: posts.flatMap(post => post.comments ?? []).filter(item => isMine(item.author)).length,
            alt: feed?.alts?.me ? 1 : 0, unmasked: Object.entries(feed?.alts ?? {}).filter(([key, alt]) => key !== 'me' && alt.discovered !== 'no').length,
            wall: phone?.wall === true ? 1 : 0,
        };
        for (const [key, n] of Object.entries(found)) if (n) add(feats, key, n);
    }
    if (days.size) feats.counts.days = days.size;
    feats.lastDay = [...days].sort().at(-1) ?? '';
    return feats;
}

export function createFeats(ctx) {
    const { store, kernel, bus, clock, host, getSettings, offsetMinutes, logger = console } = ctx;
    const zoneOf = at => resolveZoneParts(at, { offsetMinutes });
    const today = () => zoneOf(clock.now()).dateStr;
    const recording = () => kernel.isEnabled() && !host.storage?.readOnly;
    let queue = [];          // 还没写进账本的几笔：feats => void
    let chain = Promise.resolve();
    let planned = false, writing = 0;
    let news = [], old = 0;  // 等着弹出来的；old = 补算出来的有几枚
    let openedOn = '';
    const typing = new Set();
    const counted = new Set(); // 同一条消息只数一次

    const busy = () => typing.size > 0 || (ctx.cadence?.inFlight() ?? 0) > 0;
    const ready = () => news.length > 0 && !writing && !busy(); // 账还没写完也先等等，好合成一条
    const tell = () => { if (ready()) bus.emit('feats:news', {}); };

    async function write(ops, past) {
        // 有别的改动没存上、等着用户重试时不插队，不然那份草稿就作废了。
        if (store.getPending('settings')) { queue.unshift(...ops); return; }
        const day = today();
        let won = [];
        try {
            await store.mutateSettings(settings => {
                const feats = settings.feats = normalizeFeats(settings.feats);
                for (const op of ops) op(feats);
                won = award(feats, past ? '' : day);
                if (!past && settings.brain?.profile?.feats !== false) feats.fresh = [...feats.fresh, ...won].slice(-12);
            });
        } catch (error) { logger.warn?.('[蓝图Live] 成就没记上', error); return; }
        news.push(...won);
        if (past) old += won.length;
        bus.emit('feats:changed', {});
    }
    function flush(past = false) {
        writing++;
        chain = chain.then(() => { const ops = queue.splice(0); return ops.length ? write(ops, past) : undefined; })
            .catch(error => logger.warn?.('[蓝图Live] 成就没记上', error))
            .then(() => { writing--; tell(); });
        return chain;
    }
    /** wait：TA 还在一句句回，攒到回完再一起写。 */
    function note(op, wait = false) {
        if (!recording()) return;
        queue.push(op);
        if (planned || (wait && busy())) return;
        planned = true;
        void Promise.resolve().then(() => { planned = false; return flush(); });
    }
    const did = (act, n) => note(feats => add(feats, act, n));

    function recount() {
        if (!recording() || getSettings().feats) return;
        const past = countPast(getSettings(), zoneOf);
        if (!Object.keys(past.counts).length && !Object.keys(past.people).length) return;
        queue.unshift(feats => { Object.assign(feats, structuredClone(past)); });
        void flush(true);
    }

    function find(threadId, msgId) {
        const settings = getSettings(), here = store.getLifeId();
        const places = [[ctx.getComposedState(), here], [settings.brain, 'brain'], [settings.phone, null],
            ...Object.entries(settings.lives ?? {}).map(([id, life]) => [life.phone, id])];
        for (const [phone, lifeId] of places) {
            const thread = phone?.threads?.[threadId];
            const msg = thread?.hotMessages?.findLast(item => item.id === msgId);
            if (msg) return { msg, phone, thread, lifeId };
        }
        return null;
    }
    bus.on('message:added', ({ threadId, msgId, again }) => {
        if (!recording() || again || !msgId || counted.has(msgId)) return;
        const hit = find(threadId, msgId);
        if (!hit) return;
        counted.add(msgId);
        if (counted.size > 400) counted.delete(counted.values().next().value);
        const { msg, phone, thread, lifeId } = hit, contact = phone.contacts?.[threadId];
        const brain = lifeId === 'brain';
        const { dateStr: day, hour } = zoneOf(clock.now());
        const facts = { brain, day, hour, story: lifeId == null, perspective: contact?.perspective === true,
            person: brain || isGroup(phone, threadId, thread) || !contact ? '' : personKey(threadId) };
        const slim = { from: msg.from, kind: msg.kind };
        note(feats => countMessage(feats, slim, facts), slim.from !== 'me');
    });
    bus.on('feats:did', ({ act, contactId }) => {
        if (act !== 'clear') return did(act);
        const contact = store.getPhoneState()?.contacts?.[contactId];
        if (contact && !contact.isBrain) note(feats => { (feats.people[personKey(contactId)] ??= { n: 0, last: '' }).cleared = true; });
    });
    // 人生里的见面：第一段写成了才算见到，重写同一段、后面几段都不再计。
    bus.on('lifeMeet:committed', ({ sessionId, segment }) => {
        const meet = [getSettings().brain?.offline, ...Object.values(getSettings().lives ?? {})].map(life => life?.meets?.[sessionId]).find(Boolean);
        if (meet?.segments?.length === 1 && !(segment?.swipeCount > 1)) did('meet');
    });
    const heard = new Set();
    for (const { count, on } of FEATS) {
        if (!on || heard.has(count)) continue;
        heard.add(count);
        bus.on(on[0], event => { if (!on[1] || on[1](event ?? {})) did(count); });
    }

    async function settled() {
        await flush();
        for (let i = 0; i < 20 && ctx.cadence?.inFlight(); i++) await null; // 等这一轮自己收尾
        tell();
    }
    bus.on('message:typing', ({ threadId, typing: on }) => {
        if (on) { if (kernel.isEnabled()) typing.add(threadId); } else if (typing.delete(threadId)) void settled();
    });
    bus.on('turn:status', ({ status }) => { if (status === 'done' || status === 'failed') void settled(); });
    for (const event of ['context:changed', 'chat:switched']) bus.on(event, () => { typing.clear(); void settled(); });
    bus.on('feats:changed', ({ restored } = {}) => {
        if (!restored) return;
        queue = []; news = []; old = 0; openedOn = '';
        recount();
    });

    /** 还没跟主脑提过、又是刚拿到的几枚。 */
    function untold() {
        const { fresh, got } = normalizeFeats(getSettings().feats);
        const day = today();
        return fresh.filter(id => got[id] && daysApart(got[id], day) <= FRESH_DAYS).slice(-3);
    }
    function markTold(ids) {
        if (ids?.length) return store.mutateSettings(settings => { if (settings.feats) { const { fresh } = settings.feats; settings.feats.fresh = fresh.slice(fresh.lastIndexOf(ids.at(-1)) + 1); } });
    }

    /** 「手机里的人」：打开页面才从现有聊天里算，不另存。每行一个人。 */
    function people() {
        const settings = getSettings(), here = store.getLifeId();
        const story = host.capabilities?.floor === false ? null : ctx.getComposedState(undefined, null);
        const places = [[story ?? settings.phone, '', null], ...Object.entries(settings.lives ?? {}).map(([id, life]) => [life.phone, life.name, id])];
        const now = clock.now();
        const all = places.flatMap(([phone, life, lifeId]) => Object.entries(phone?.contacts ?? {}).flatMap(([id, contact]) => {
            const thread = phone.threads?.[id];
            if (contact.isBrain || !thread || contact.kind === 'group' || isGroup(phone, id, thread)) return [];
            const msgs = (thread.hotMessages ?? []).filter(m => knownMessage(m) && !SILENT.has(m.kind) && Number.isFinite(m.createdAt) && (!m.origin || m.origin === 'live'));
            const stored = (thread.archiveShards ?? []).reduce((sum, shard) => sum + whole(shard.count), 0);
            if (!msgs.length && !stored) return [];
            let opens = 0, before = -Infinity, late = -1, lateAt = '';
            for (const msg of msgs) {
                if (msg.createdAt - before > SITTING && msg.from !== 'me') opens++;
                before = msg.createdAt;
                const { hour, minute, clock: at } = zoneOf(msg.createdAt);
                const night = (hour + 19) % 24 * 60 + minute; // 一夜从傍晚数到清晨五点
                if (msg.from === 'me' && (hour >= 21 || hour < 5) && night > late) { late = night; lateAt = at; }
            }
            const since = Math.min(contact.addedAt > 0 ? contact.addedAt : Infinity, msgs[0]?.createdAt ?? Infinity);
            const { name, remark, avatar = '' } = contact;
            return [{ who: { id, name: shownName({ name, remark }), avatar, life, here: lifeId === here },
                total: msgs.length + stored, opens, late, lateAt, days: Number.isFinite(since) ? Math.max(0, daysApart(zoneOf(since).dateStr, zoneOf(now).dateStr)) : -1 }];
        }));
        const top = (key, least, line) => {
            const best = all.reduce((max, item) => (item[key] >= least && item[key] > (max?.[key] ?? -1) ? item : max), null);
            return best ? [{ key, who: best.who, ...line(best) }] : [];
        };
        return [
            ...top('total', 1, item => ({ n: item.total })),
            ...top('opens', 1, item => ({ n: item.opens })),
            ...top('late', 0, item => ({ at: item.lateAt })),
            ...top('days', 0, item => ({ n: item.days })),
        ];
    }

    return {
        untold: () => untold().map(id => ({ id, name: byId.get(id).name, how: byId.get(id).how })),
        markTold,
        api: {
            /** 成就页要的全部：没拿到的秘密只给一个空位，不给名字和条件。 */
            get() {
                const feats = normalizeFeats(getSettings().feats);
                for (const op of queue) op(feats);
                const has = id => Object.hasOwn(feats.got, id);
                const show = ({ id, name, how, tier, count, goal, group }) => (group === 'secret' && !has(id) ? { hidden: true }
                    : { id, name, how, tier, got: has(id), date: feats.got[id] ?? '', goal, have: Math.min(goal, amount(feats, count)), worn: feats.worn === id });
                return { total: FEATS.length, got: FEATS.filter(feat => has(feat.id)).length, people: people(),
                    groups: GROUPS.map(([id, title]) => ({ id, title, items: FEATS.filter(feat => feat.group === id).map(show) })) };
            },
            /** 只要几枚、挂着哪枚时用这个，不翻聊天。 */
            summary() {
                const { got, worn } = normalizeFeats(getSettings().feats);
                return { total: FEATS.length, got: FEATS.filter(feat => Object.hasOwn(got, feat.id)).length, title: Object.hasOwn(got, worn) ? byId.get(worn).name : '' };
            },
            /** 给预设的奖杯柜：只有次数，不带名字、联系人和内容。 */
            tally() {
                const feats = normalizeFeats(getSettings().feats);
                const got = FEATS.filter(feat => Object.hasOwn(feats.got, feat.id)).length;
                return { got, ...Object.fromEntries(TALLY.map(key => [key, amount(feats, key)])) };
            },
            /** 把一枚成就的名字挂在蓝图编号旁；留空 = 摘下。 */
            async wear(id = '') {
                kernel.guard();
                const feats = normalizeFeats(getSettings().feats);
                if (id && !Object.hasOwn(feats.got, id)) throw new LiveError('rejected', '还没拿到这一枚');
                await store.mutateSettings(settings => { settings.feats = normalizeFeats(settings.feats); settings.feats.worn = id; });
                bus.emit('feats:changed', {});
            },
            /** 取走等着弹的那几枚；TA 还在回、正在见面时先不给。 */
            takeNews() {
                if (!kernel.isEnabled() || !ready() || ctx.lifeMeet?.paused(store.getLifeId())) return null;
                const out = { names: news.map(id => byId.get(id).name), old: old === news.length };
                news = []; old = 0;
                return out;
            },
            /** 手机翻开了。一天记一次。 */
            opened() {
                const day = today();
                if (!recording() || openedOn === day) return;
                openedOn = day;
                if (getSettings().feats?.lastDay === day) return;
                note(feats => { if (feats.lastDay !== day) { feats.lastDay = day; add(feats, 'days'); } });
            },
            changedWallpaper: () => did('wallpaper'),
        },
        module: {
            id: 'feats',
            activate: recount,
            async deactivate() { typing.clear(); await flush(); },
        },
    };
}
