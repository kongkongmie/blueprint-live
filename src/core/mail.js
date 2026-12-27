import { knownMessage } from './bond/state.js';
// 信箱：寄信与 TA 出门。请求只在用户寄出、送 TA 出门的那一刻发一次，走副 API；写好的内容封进 arrivals，到点才送。
// 存档在 phone.mail：letters（到手的信、明信片和我寄出的信）、drafts（没寄成的）、trips（正在外面的）、past（去过哪）、wrote（TA 上次主动寄信）。
import { MAX_ITEMS, SPANS, brief, letterSignal, parseLetter, parseTrip, tripSignal } from '../memory/mail-format.js';
import { resolveZoneParts } from '../realtime/clocks.js';
import { makeId } from '../storage/schema.js';
import { LiveError } from './errors.js';
import { createLifeWriter } from './life-writer.js';

const HOUR = 3600_000, DAY = 24 * HOUR;
const MAX_LETTER = 5000, MAX_WISH = 60, MAX_ITEM = 20;
const WRITE_EVERY = 7 * DAY; // TA 主动寄信最多一周一封
const WRITE_AFTER = 12; // 聊过几句才谈得上寄信
/** 单程路上多久（小时）。 */
export const DISTANCES = Object.freeze({
    near: { label: '同城', note: '半天', hours: [9, 14] }, mid: { label: '外地', note: '一两天', hours: [26, 46] }, far: { label: '很远', note: '三四天', hours: [70, 94] },
});
const PEN = [3, 9]; // 读完信、写好回信

const FAR = /新疆|乌鲁木齐|喀什|伊犁|西藏|拉萨|香港|澳门|台北|台湾|东京|大阪|京都|首尔|曼谷|新加坡|伦敦|巴黎|柏林|罗马|莫斯科|纽约|洛杉矶|旧金山|多伦多|温哥华|悉尼|墨尔本|国$/;
const tidyCity = city => String(city ?? '').trim().replace(/(?:特别行政区|市|区|县)$/, '');
/** 按两边城市猜档位；有一边没填就当外地。 */
export function guessDistance(mine, theirs) {
    const [a, b] = [tidyCity(mine), tidyCity(theirs)];
    if (!a || !b) return 'mid';
    if (a === b || a.includes(b) || b.includes(a)) return 'near';
    const abroad = city => FAR.test(city) || /^[\x20-\x7e]+$/.test(city);
    return abroad(a) || abroad(b) ? 'far' : 'mid';
}

/** 邮差和旅人都不在半夜敲门：落在夜里就挪到早上。 */
export function daytime(at, offsetMinutes) {
    const local = at + offsetMinutes * 60_000, sinceMidnight = ((local % DAY) + DAY) % DAY;
    if (sinceMidnight >= 8 * HOUR && sinceMidnight < 21 * HOUR) return at;
    const early = 8 * HOUR + (at % (50 * 60_000));
    return at - sinceMidnight + early + (sinceMidnight >= 21 * HOUR ? DAY : 0);
}

const zone = (at, offsetMinutes) => resolveZoneParts(at, { offsetMinutes });
/** 大概什么时候：今天下午 / 后天上午 / 12 月 27 日傍晚。 */
export function aboutWhen(at, now, offsetMinutes) {
    if (at <= now) return '马上就到';
    const a = zone(at, offsetMinutes), days = a.dayIndex - zone(now, offsetMinutes).dayIndex;
    return (['今天', '明天', '后天'][days] ?? `${a.month} 月 ${a.day} 日`) + a.period;
}

export function createMail(ctx) {
    const { store, kernel, clock, bus, me, getSettings, arrivals, random = Math.random } = ctx;
    const changed = contactId => bus.emit('mail:changed', { contactId });
    const writer = createLifeWriter(ctx, { purpose: 'life-mail', changed });
    const { offset, inLife, phoneNow, leave } = writer;
    const between = ([low, high]) => (low + random() * (high - low)) * HOUR;
    const box = phone => {
        const mail = phone.mail ??= {};
        mail.letters ??= [];
        for (const key of ['drafts', 'trips', 'past', 'wrote']) mail[key] ??= {};
        return mail;
    };
    const read = () => phoneNow()?.mail ?? {};
    const cityGap = contact => guessDistance(getSettings().location?.city, contact?.city);

    const need = contactId => writer.need(contactId, '信只能寄给人生里的联系人');
    function dropDraft(phone, contactId, kind) {
        const { drafts } = box(phone);
        if (drafts[contactId]) delete drafts[contactId][kind];
        if (drafts[contactId] && !Object.keys(drafts[contactId]).length) delete drafts[contactId];
    }
    async function keepDraft(scope, contactId, kind, draft) {
        await scope.mutatePhone(phone => {
            if (!phone.contacts[contactId]) return;
            if (draft) (box(phone).drafts[contactId] ??= {})[kind] = draft;
            else dropDraft(phone, contactId, kind);
        });
    }

    const ask = job => writer.ask({ ...job, keep: draft => keepDraft(job.scope, job.contactId, job.kind, draft),
        words: { busy: job.kind === 'letter' ? '上一封还在寄' : 'TA 正在收拾东西', cancelled: '已取消，写的内容还在' } });

    const card = mail => ({ kind: 'mail', mail });

    // —— 到点送达
    arrivals.handle('letter-out', (phone, item) => {
        const letter = box(phone).letters.find(entry => entry.id === item.data.letterId);
        if (!letter) return {};
        letter.arrivedAt = item.at;
        item.openedAt = item.at;
        return { msgId: leave(phone, item.contactId, item.at, card({ type: 'sent', letterId: letter.id, brief: brief(letter.text) }), 'me') };
    });
    // 送到之后归信箱管，送达记录里不再留一份。
    const receive = (phone, item, kind) => {
        const { data } = item;
        box(phone).letters.push({ id: item.id, kind, from: item.contactId, contactId: item.contactId, ...data, sentAt: data.sentAt ?? item.sentAt, at: item.at, readAt: 0, starred: false });
        item.data = {};
        item.openedAt = item.at;
        return { msgId: leave(phone, item.contactId, item.at, card({ type: kind, letterId: item.id, brief: brief(data.text), ...(kind === 'postcard' && { place: data.place, desc: data.desc }) })) };
    };
    arrivals.handle('letter', (phone, item) => receive(phone, item, 'letter'));
    arrivals.handle('bond-letter', (phone, item) => {
        delete item.data.bondPlan;
        return receive(phone, item, 'letter');
    });
    arrivals.handle('postcard', (phone, item) => receive(phone, item, 'postcard'));
    arrivals.handle('trip-home', (phone, item) => {
        const mail = box(phone), { tripId, says, place, used, gift, early } = item.data;
        if (mail.trips[item.contactId]?.id === tripId) delete mail.trips[item.contactId];
        mail.past[item.contactId] = [...(mail.past[item.contactId] ?? []), place].slice(-8);
        const msgId = leave(phone, item.contactId, item.at, card({ type: 'home', place, ...(used?.length && { used }), ...(gift && { gift }), ...(early === true && { early }) }));
        for (const text of says) leave(phone, item.contactId, item.at, { kind: 'text', text });
        item.data = {};
        item.openedAt = item.at;
        return { msgId };
    });
    const KINDS = new Set(['letter-out', 'letter', 'postcard', 'trip-home', 'bond-letter']);
    bus.on('arrival:landed', ({ lifeId, kind, contactId, msgId }) => {
        if (!KINDS.has(kind)) return;
        if (msgId) bus.emit('message:added', { lifeId, threadId: contactId, msgId });
        changed(contactId);
    });
    bus.on('contact:changed', ({ contactId, deleted }) => {
        if (!deleted) return;
        for (const kind of ['letter', 'trip']) writer.cancel(contactId, kind, '联系人已删除');
        arrivals.arm();
    });

    const coming = (phone, contactId, kind) => (phone?.arrivals ?? []).filter(item => !item.landedAt && item.contactId === contactId && item.kind === kind);
    /** 两个人已经拆开看过的信，写回信时带上最近几封。 */
    function pastLetters(phone, contactId, userLabel, name) {
        return (phone.mail?.letters ?? []).filter(l => l.kind === 'letter' && l.contactId === contactId && !l.forgotten && (l.from !== 'me' || l.arrivedAt)).slice(-4)
            .map(l => `—— ${l.from === 'me' ? userLabel : name}的信 ——\n${[...l.text].slice(0, 1200).join('')}`);
    }

    function viewLetter(letter, full) {
        const { text, enclosed, forgotten, ...rest } = letter;
        const open = full || letter.from === 'me' || !!letter.readAt;
        return structuredClone(open ? { ...rest, text, ...(enclosed && { enclosed }) } : rest);
    }
    const newest = letter => letter.from === 'me' ? letter.sentAt : letter.at;
    /** 在路上的信：只有谁、哪种、大概几时。我的信还没到 TA 手里时，不提回信。 */
    function onWay(phone) {
        const now = clock.now(), off = offset(), way = (phone.arrivals ?? []).filter(item => !item.landedAt);
        const out = way.filter(item => item.kind === 'letter-out').map(item => ({ id: item.id, type: 'out', contactId: item.contactId, at: item.at, letterId: item.data.letterId, when: aboutWhen(item.at, now, off) }));
        const back = way.filter(item => item.kind === 'letter' && !out.some(o => o.letterId === item.data.replyTo))
            .map(item => ({ id: item.id, type: item.data.replyTo ? 'reply' : 'letter', contactId: item.contactId, at: item.at, when: aboutWhen(item.at, now, off) }));
        return [...out, ...back].sort((a, b) => a.at - b.at);
    }

    const api = {
        spans: SPANS, distances: DISTANCES, limits: { items: MAX_ITEMS, item: MAX_ITEM, wish: MAX_WISH, letter: MAX_LETTER },
        available: () => kernel.isEnabled() && inLife(store.getLifeId()),
        /** 信箱里的全部：没拆的在前，其余新的在前；还在路上的只有大概时间。没拆的信不给正文。 */
        list() {
            const phone = phoneNow();
            if (!phone) return { unread: [], letters: [], coming: [], trips: [], drafts: [] };
            const letters = [...(read().letters ?? [])].sort((a, b) => newest(b) - newest(a)).map(letter => viewLetter(letter));
            const waiting = letter => letter.from !== 'me' && !letter.readAt;
            return { unread: letters.filter(waiting), letters: letters.filter(letter => !waiting(letter)), coming: onWay(phone),
                trips: Object.keys(read().trips ?? {}).map(id => api.trip(id)),
                drafts: Object.entries(read().drafts ?? {}).filter(([, own]) => own.letter?.text).map(([contactId, own]) => ({ contactId, text: own.letter.text, error: own.letter.error ?? '', busy: api.busy(contactId, 'letter') })) };
        },
        unread: () => (read().letters ?? []).filter(letter => letter.from !== 'me' && !letter.readAt).length,
        get(id) {
            const letter = (read().letters ?? []).find(entry => entry.id === id);
            return letter ? viewLetter(letter) : null;
        },
        /** 拆开：从此才给正文。 */
        async open(id) {
            const letter = (read().letters ?? []).find(entry => entry.id === id);
            if (!letter) return null;
            if (letter.from !== 'me' && !letter.readAt) {
                await store.scoped(store.getLifeId()).mutatePhone(phone => { const found = box(phone).letters.find(entry => entry.id === id); if (found) found.readAt = clock.now(); });
                changed(letter.contactId);
            }
            return viewLetter(letter, true);
        },
        async star(id, on = true) {
            await store.scoped(store.getLifeId()).mutatePhone(phone => { const letter = box(phone).letters.find(entry => entry.id === id); if (letter) letter.starred = !!on; });
            changed();
        },
        async remove(id, { confirm = false } = {}) {
            if (confirm !== true) throw new LiveError('rejected', '删掉信需要明确确认');
            const letter = (read().letters ?? []).find(entry => entry.id === id);
            if (!letter) return;
            if (letter.from === 'me' && !letter.arrivedAt) throw new LiveError('rejected', '这封信还在路上，等 TA 收到再删');
            await store.scoped(store.getLifeId()).mutatePhone(phone => { box(phone).letters = box(phone).letters.filter(entry => entry.id !== id); });
            changed(letter.contactId);
        },
        distance: contactId => cityGap(phoneNow()?.contacts?.[contactId]),
        /** 现在寄出，TA 大概几时收到、回信大概几时到。 */
        estimate(contactId, distance) {
            const now = clock.now(), off = offset(), { hours: [low, high] } = DISTANCES[distance] ?? DISTANCES[api.distance(contactId)];
            const leg = (low + high) / 2 * HOUR, trip = read().trips?.[contactId], reach = daytime(Math.max(now + leg, trip ? trip.endAt + HOUR : 0), off);
            return { reach: aboutWhen(reach, now, off), back: aboutWhen(daytime(reach + (PEN[0] + PEN[1]) / 2 * HOUR + leg, off), now, off) };
        },
        busy: writer.busy,
        cancel: (contactId, kind) => writer.cancel(contactId, kind, '先不寄了'),
        draft: (contactId, kind = 'letter') => structuredClone(read().drafts?.[contactId]?.[kind] ?? null),
        /** 写到一半离开也留着；空的就清掉。 */
        async saveDraft(contactId, { text = '', distance, replyTo } = {}) {
            const lifeId = store.getLifeId();
            if (!phoneNow()?.contacts?.[contactId] || api.busy(contactId, 'letter')) return;
            const body = String(text).slice(0, MAX_LETTER);
            await keepDraft(store.scoped(lifeId), contactId, 'letter', body.trim() ? { text: body, ...(distance && { distance }), ...(replyTo && { replyTo }) } : null);
        },
        async send(contactId, { text, distance, replyTo } = {}) {
            const { lifeId, contact, scope } = need(contactId);
            const body = String(text ?? '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_LETTER);
            if (!body) throw new LiveError('rejected', '信还是空的');
            const way = Object.hasOwn(DISTANCES, distance ?? '') ? distance : cityGap(contact);
            const off = offset(), sentAt = clock.now(), trip = scope.getPhoneState().mail?.trips?.[contactId];
            // TA 出门在外时，信先躺在家里，回来才拆。
            const reachAt = daytime(Math.max(sentAt + between(DISTANCES[way].hours), trip ? trip.endAt + HOUR : 0), off);
            const backAt = daytime(reachAt + between(PEN) + between(DISTANCES[way].hours), off);
            const who = me(lifeId).name || '用户';
            const id = makeId('letter', sentAt);
            await ask({ lifeId, contactId, scope, kind: 'letter', draft: { text: body, distance: way, ...(replyTo && { replyTo }) }, at: reachAt, mode: 'letter',
                signal: userLabel => letterSignal({ userLabel, text: body }), mail: { past: pastLetters(scope.getPhoneState(), contactId, who, contact.name) },
                parse(raw) { const letter = parseLetter(raw); if (!letter) throw new LiveError('empty', 'TA 没写出信来，再寄一次试试'); return letter; },
                commit: reply => scope.mutatePhone(phone => {
                    arrivals.put(phone, { kind: 'letter-out', contactId, at: reachAt, data: { letterId: id } });
                    arrivals.put(phone, { kind: 'letter', contactId, at: backAt, data: { ...reply, replyTo: id, sentAt: reachAt } });
                    const mail = box(phone);
                    mail.letters.push({ id, kind: 'letter', from: 'me', contactId, text: body, distance: way, sentAt, arrivedAt: 0, starred: false, ...(replyTo && { replyTo }) });
                    dropDraft(phone, contactId, 'letter');
                }) });
            arrivals.arm();
            changed(contactId);
            const now = clock.now();
            return { id, reach: aboutWhen(reachAt, now, off), back: aboutWhen(backAt, now, off) };
        },
        // —— 出门
        trip(contactId) {
            const trip = read().trips?.[contactId];
            return trip ? { ...structuredClone(trip), when: aboutWhen(trip.endAt, clock.now(), offset()) } : null;
        },
        async depart(contactId, { wish = '', items = [], span = 'day' } = {}) {
            const { lifeId, scope } = need(contactId);
            if (scope.getPhoneState().mail?.trips?.[contactId]) throw new LiveError('rejected', 'TA 已经在外面了，等 TA 回来再说');
            if (!Object.hasOwn(SPANS, span)) throw new LiveError('rejected', '没有这种走法');
            const clean = (value, max) => [...String(value ?? '').replace(/[\s｜|、]+/g, ' ').trim()].slice(0, max).join('');
            const plan = { wish: clean(wish, MAX_WISH), items: [...new Set(items.map(item => clean(item, MAX_ITEM)).filter(Boolean))].slice(0, MAX_ITEMS), span };
            const off = offset(), { hours, cards } = SPANS[span];
            const said = [];
            await ask({ lifeId, contactId, scope, kind: 'trip', draft: plan, at: clock.now(), mode: 'trip', signal: userLabel => tripSignal({ userLabel, ...plan }),
                mail: { past: (scope.getPhoneState().mail?.past?.[contactId] ?? []).map(place => '- ' + place), vars: { cards, hours } },
                parse(raw, speaker) { const out = parseTrip(raw, { speaker }); if (!out.cards.length) throw new LiveError('empty', '这一趟没安排好，再送一次试试'); return out; },
                commit: trip => setOut(trip) });
            async function setOut(trip) {
                const startedAt = clock.now(), endAt = daytime(startedAt + hours * HOUR, off), id = makeId('trip', startedAt);
                const place = trip.place || plan.wish || '外面', end = zone(endAt, off);
                await scope.mutatePhone(phone => {
                    if (box(phone).trips[contactId]) throw new LiveError('rejected', 'TA 已经在外面了');
                    let last = startedAt;
                    // 照 TA 写的时候寄到；没写、写乱了就均匀分开，夜里不送，也不会晚过回家。
                    const times = trip.cards.map((item, i) => item.hours > 0 && item.hours < hours ? item.hours : hours * (i + 1) / (trip.cards.length + 1)).sort((a, b) => a - b);
                    trip.cards.forEach((item, i) => {
                        const latest = endAt - (trip.cards.length - i) * 10 * 60_000;
                        const at = Math.min(latest, Math.max(last + 5 * 60_000, daytime(startedAt + times[i] * HOUR, off)));
                        last = at;
                        arrivals.put(phone, { kind: 'postcard', contactId, at, data: { tripId: id, place, desc: item.desc, text: item.text } });
                    });
                    // 出门期间才到的信，等 TA 回家再拆，回信跟着顺延。
                    for (const out of coming(phone, contactId, 'letter-out').filter(item => item.at < endAt + HOUR)) {
                        const delay = daytime(endAt + HOUR, off) - out.at;
                        out.at += delay;
                        for (const back of coming(phone, contactId, 'letter')) if (back.data.replyTo === out.data.letterId) { back.at = daytime(back.at + delay, off); back.data.sentAt = out.at; }
                    }
                    arrivals.put(phone, { kind: 'trip-home', contactId, at: endAt, data: { tripId: id, place, used: trip.used, gift: trip.gift,
                        says: trip.says.length ? trip.says : ['我回来了。'], early: trip.early } });
                    box(phone).trips[contactId] = { id, contactId, place, ...plan, startedAt, endAt, line: `出门在外，去了${place}，${end.month} 月 ${end.day} 日${end.period}回来` };
                    dropDraft(phone, contactId, 'trip');
                    said.push(leave(phone, contactId, startedAt, card({ type: 'depart', place, span, items: plan.items }), 'me'),
                        ...trip.leaving.map(text => leave(phone, contactId, startedAt, { kind: 'text', text })));
                });
            }
            arrivals.arm();
            for (const msgId of said) bus.emit('message:added', { lifeId, threadId: contactId, msgId });
            changed(contactId);
            return api.trip(contactId);
        },
        /** 叫 TA 提前回来：没寄到的明信片不再送，马上到家。 */
        async callHome(contactId) {
            const { scope } = need(contactId);
            await scope.mutatePhone(phone => {
                const trip = box(phone).trips[contactId];
                if (!trip) throw new LiveError('rejected', 'TA 已经在家了');
                phone.arrivals = phone.arrivals.filter(item => item.landedAt || item.kind !== 'postcard' || item.data.tripId !== trip.id);
                const home = phone.arrivals.find(item => !item.landedAt && item.kind === 'trip-home' && item.data.tripId === trip.id);
                if (!home) { delete box(phone).trips[contactId]; return; }
                home.at = clock.now();
                home.data = { tripId: trip.id, place: trip.place, early: true, says: home.data.early?.length ? home.data.early : ['我回来了。'] };
            });
            await arrivals.settle();
            changed(contactId);
        },
    };

    return {
        api, onWay,
        /** 这一轮要不要告诉 TA 可以寄信：聊熟了、没有信在路上、一周内没寄过、人在家。 */
        canPost(phone, contactId) {
            const thread = phone?.threads?.[contactId];
            return !!thread && (thread.hotMessages.filter(knownMessage).length >= WRITE_AFTER || !!thread.archiveShards?.length) && !phone.mail?.trips?.[contactId]
                && !coming(phone, contactId, 'letter').length && clock.now() - (phone.mail?.wrote?.[contactId] ?? -Infinity) >= WRITE_EVERY;
        },
        /** 聊天回信里带的信：和那一轮一起落盘，同样过一阵才到。 */
        post(phone, contactId, letter) {
            const now = clock.now();
            arrivals.put(phone, { kind: 'letter', contactId, at: daytime(now + between(DISTANCES[cityGap(phone.contacts[contactId])].hours), offset()), data: { ...letter, sentAt: now } });
            box(phone).wrote[contactId] = now;
        },
        posted() { arrivals.arm(); changed(); },
        /** 聊天时提醒 TA 自己有信在路上，只说有，不说写了什么。 */
        note(phone, contactId) {
            const now = clock.now(), sent = coming(phone, contactId, 'letter').filter(item => (item.data.sentAt ?? item.sentAt) <= now);
            return sent.length ? `你给<user>寄的信还在路上，大概${aboutWhen(sent[0].at, now, offset())}到。` : '';
        },
        /** 连记忆一起清空：路上的东西作废，旧信留在信箱里，但 TA 不再记得。 */
        forget(phone, contactId) {
            phone.arrivals = (phone.arrivals ?? []).filter(item => item.contactId !== contactId || !KINDS.has(item.kind));
            const mail = box(phone);
            for (const key of ['trips', 'past', 'wrote']) delete mail[key][contactId];
            mail.letters = mail.letters.filter(l => l.contactId !== contactId || l.from !== 'me' || l.arrivedAt);
            for (const letter of mail.letters) if (letter.contactId === contactId) letter.forgotten = true;
        },
        module: { id: 'mail', activate() {}, deactivate() { writer.clear(); } },
    };
}
