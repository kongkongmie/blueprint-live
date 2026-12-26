// 早晨一页：主脑的功能。日期、天气、约定、昨晚谁找过你、今天会到的信都从现有存档里算，打开不发请求；
// 主脑那几句点了才写，一天一次，走副 API。内容跨所有人生，正文里的手机不算在内。
// 存档在 settings.brain.morning：{ pages: [{ date, …那天页上的字, words }] 最近七页, amount }；「自动写」是主脑资料里的开关。
import { nameBook } from './names.js';
import { stripThinking } from '../memory/line-protocol.js';
import { describeMessagePlain, messageLine } from '../memory/message-format.js';
import { labeled, promptAmount } from '../memory/prompts.js';
import { assembleRequest } from '../memory/request.js';
import { agreementDay, numeral, solarTerm } from '../realtime/almanac.js';
import { DAY_MS, HOUR_MS, diffDateStrDays, resolvePhoneClock, resolveZoneParts, upcomingAnniversaries } from '../realtime/clocks.js';
import { festivalsOn } from '../realtime/festivals.js';
import { cityKey } from '../realtime/story-weather.js';
import { LiveError } from './errors.js';

const BRAIN = 'brain';
const KEEP = 7;               // 留几页，今天也算一页
const OFFER = [5, 11];        // 主屏那一行几点到几点出现
const NIGHT = [18, 5];        // 昨晚：昨天傍晚六点到今天清晨五点
const SOON = 3, SOON_ANNIVERSARY = 7; // 几天内算快到了
const AMOUNTS = ['less', 'normal', 'more'];
const QUIET = new Set(['sep', 'system_note', 'retracted']);
const PARTS = ['today', 'soon', 'night', 'mail'];
const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
const cut = (text, max) => { const chars = [...String(text ?? '').replace(/\s+/g, ' ').trim()]; return chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join(''); };
const byDay = (a, b) => a.daysLeft - b.daysLeft;
const clockOf = item => /(\d{1,2})[:：](\d{2})/.exec(item.when)?.slice(1).reduce((h, m) => +h * 60 + +m) ?? 1440; // 没写钟点的排后面

/** 模型写回来的几段。没写出东西就是空的。 */
export const parseWords = raw => stripThinking(raw).replace(/<\/?live>/g, '\n').split(/\r?\n/)
    .map(line => line.replace(/^\s*(?:\[LOAD:\]\s*)?(?:#{1,3}\s+|[-*•]\s+|>\s*)?/i, '').replace(/\*\*/g, '').trim())
    .filter(line => line && !/^(?:```|-{3,}$)/.test(line)).slice(0, 12).map(line => line.slice(0, 1200));

export function createMorning(ctx) {
    const { store, kernel, clock, bus, subApi, host, brain, getSettings, offsetMinutes, logger = console } = ctx;
    const scope = store.scoped(BRAIN);
    let running = null;    // { date, controller, done }
    let failed = null;     // { date, kind, message }
    let opened = '';       // 这次开着手机时翻过哪天的
    const zone = (at = clock.now()) => resolveZoneParts(at, { offsetMinutes });
    const saved = () => { const value = scope.getPhoneState()?.morning; return plain(value) ? value : {}; };
    const pages = () => (Array.isArray(saved().pages) ? saved().pages : []).filter(page => plain(page) && /^\d{4}-\d{2}-\d{2}$/.test(page.date));
    const find = date => pages().find(page => page.date === date);
    const amount = () => AMOUNTS.includes(saved().amount) ? saved().amount : 'normal';
    const recording = () => kernel.isEnabled() && !host.storage?.readOnly;
    const changed = () => bus.emit('morning:changed', {});

    // —— 页上印好的部分：全是现算的
    function lifeDays(chat, at) {
        const date = resolvePhoneClock({ worldMode: chat?.worldMode ?? 'parallel', calendarAnchor: chat?.calendarAnchor, now: at, offsetMinutes }).dateStr;
        return { date, weekday: (zone(at).dayIndex + 4) % 7 };
    }
    const dayWord = (n, weekday) => ['今天', '明天', '后天'][n] ?? (n < 6 ? '周' + '日一二三四五六'[(weekday + n) % 7] : `${n} 天后`);
    function plans(phone, chat, own) {
        const now = clock.now(), here = lifeDays(chat, now);
        const agreements = (phone.agreements ?? []).filter(item => item.state === 'active').flatMap(item => {
            const said = item.updatedAt || item.createdAt || now;
            const found = agreementDay(item.whenText, lifeDays(chat, said), here);
            const daysLeft = found ? diffDateStrDays(found.date, here.date) : -1;
            const contact = phone.contacts[item.withContactId];
            return !contact || daysLeft < 0 || daysLeft > SOON ? [] : [{ kind: 'agreement', ...own, contactId: item.withContactId,
                who: contact.name, text: cut(item.text, 80), when: cut(found.rest, 20), where: cut(item.whereText, 24), daysLeft, day: dayWord(daysLeft, here.weekday) }];
        });
        const anniversaries = upcomingAnniversaries(phone.anniversaries, here.date, SOON_ANNIVERSARY).map(({ title, years, daysLeft }) =>
            ({ kind: 'anniversary', ...own, text: cut(title, 40), when: years > 0 ? `第 ${years} 年` : '', daysLeft, day: dayWord(daysLeft, here.weekday) }));
        return [...agreements, ...anniversaries];
    }
    function callers(phone, own, from, until) {
        return Object.entries(phone.threads ?? {}).flatMap(([contactId, thread]) => {
            const contact = phone.contacts?.[contactId];
            if (!contact || contact.isBrain || contact.kind === 'group' || thread.kind === 'group' || phone.groups?.[contactId]) return [];
            const said = (thread.hotMessages ?? []).filter(msg => msg.from !== 'me' && !QUIET.has(msg.kind) && !msg.displayHidden
                && (!msg.origin || msg.origin === 'live') && msg.createdAt >= from && msg.createdAt < until);
            const last = said.at(-1);
            return last ? [{ ...own, contactId, who: contact.name, text: cut(describeMessagePlain(last), 40), when: zone(last.createdAt).clock,
                count: said.length, unread: thread.unreadCount > 0, at: last.createdAt }] : [];
        });
    }
    function mails(phone, own, date) {
        const now = clock.now(), nameOf = id => phone.contacts[id]?.name;
        const row = (type, contactId, when, at) => ({ type, ...own, contactId, who: nameOf(contactId), when, at });
        const due = at => at <= now || zone(at).dateStr === date;
        const landed = (phone.mail?.letters ?? []).filter(letter => letter.from !== 'me' && !letter.readAt && zone(letter.at).dateStr === date)
            .map(letter => ({ ...row(letter.kind === 'postcard' ? 'postcard' : 'landed', letter.contactId, '', letter.at), letterId: letter.id }));
        // 还没到的只经信箱那一份抹过内容的清单
        const coming = ctx.mail.onWay(phone).filter(item => item.type !== 'out' && due(item.at)).map(item => row(item.at <= now ? 'waiting' : 'coming', item.contactId, item.when, item.at));
        // 日记本：今天还回来还没翻的，和今天早上要还的
        const books = Object.entries(phone.diary ?? {}).filter(([, own]) => own.pages?.some(entry => entry.backAt && !entry.readAt && zone(entry.backAt).dateStr === date))
            .map(([contactId, own]) => row('diary', contactId, '', own.pages.findLast(entry => entry.backAt).backAt));
        const returning = (phone.arrivals ?? []).filter(item => item.kind === 'diary' && !item.landedAt && due(item.at)).map(item => row(item.at <= now ? 'diary' : 'diary-coming', item.contactId, '', item.at));
        return [...landed, ...coming, ...books, ...returning].filter(item => item.who).sort((a, b) => a.at - b.at);
    }
    function weatherToday(date) {
        const settings = getSettings(), city = String(settings.location?.city ?? '').trim(), key = cityKey(city);
        if (!key) return null;
        const phones = [store.getPhoneState(), settings.phone, ...Object.values(settings.lives ?? {}).map(life => life.phone)];
        const record = phones.map(phone => Object.hasOwn(phone?.weatherCache ?? {}, key) ? phone.weatherCache[key] : null)
            .filter(item => item?.current && zone(item.fetchedAt).dateStr === date).sort((a, b) => b.fetchedAt - a.fetchedAt)[0];
        if (!record) return null;
        const { text, temp, hi, lo } = record.current;
        return { city: record.city || city, text, temp, hi, lo };
    }
    function compose() {
        const settings = getSettings(), z = zone(), current = store.getLifeId();
        const midnight = z.dayIndex * DAY_MS - z.offsetMinutes * 60_000;
        const lives = Object.entries(settings.lives ?? {}).sort(([a, x], [b, y]) => (b === current) - (a === current) || y.createdAt - x.createdAt);
        const page = { date: z.dateStr, month: z.month, day: z.day, weekday: z.weekday, today: [], soon: [], night: [], mail: [] };
        const all = [];
        for (const [lifeId, life] of lives) {
            const own = { lifeId, life: lives.length > 1 ? life.name : '' };
            all.push(...plans(life.phone, life.chat, own));
            page.night.push(...callers(life.phone, own, midnight - (24 - NIGHT[0]) * HOUR_MS, midnight + NIGHT[1] * HOUR_MS));
            page.mail.push(...mails(life.phone, own, z.dateStr));
        }
        // 和主脑说好的事也算
        if (settings.brain) all.push(...plans(settings.brain, null, { lifeId: BRAIN, life: '' }));
        page.today = all.filter(item => item.daysLeft === 0).sort((a, b) => clockOf(a) - clockOf(b));
        page.soon = all.filter(item => item.daysLeft > 0).sort(byDay);
        page.night.sort((a, b) => b.unread - a.unread || b.at - a.at);
        const term = solarTerm(z.dateStr);
        page.notes = [term.day === 1 ? `今天${term.name}` : `${term.name}第${numeral(term.day)}天`, ...festivalsOn(z.dateStr).filter(name => !name.startsWith(term.name))];
        const weather = weatherToday(z.dateStr);
        if (weather) page.weather = weather;
        return page;
    }

    /** 页上的本名换成昵称。今天这页认得出是哪段人生；旧页只剩人生名（只有一段时是空的）。 */
    function named(page) {
        const settings = getSettings(), lives = Object.entries(settings.lives ?? {});
        const bookOf = item => {
            const own = lives.filter(([id, life]) => (item.lifeId ? id === item.lifeId : !item.life || life.name === item.life));
            const phones = item.lifeId === BRAIN ? [] : own.map(([, life]) => life.phone);
            return nameBook(phones.flatMap(phone => Object.values(phone?.contacts ?? {}).map((c, i) => ({ ...c, id: c.id + '#' + i }))));
        };
        const rename = item => (item.who ? { ...item, who: bookOf(item).of(item.who) } : item);
        return { ...page, ...Object.fromEntries(PARTS.map(key => [key, (page[key] ?? []).map(rename)])) };
    }

    // —— 存页：翻开时留一份当天的字，往回翻看的就是它
    const imprint = page => ({ ...page, ...Object.fromEntries(PARTS.map(key => [key, page[key].map(({ lifeId, contactId, letterId, at, unread, ...text }) => text)])) });
    async function put(date, change) {
        await scope.mutatePhone(phone => {
            const morning = phone.morning = plain(phone.morning) ? phone.morning : {};
            const all = (Array.isArray(morning.pages) ? morning.pages : []).filter(plain);
            const page = change(all.find(old => old.date === date) ?? { date });
            morning.pages = [...all.filter(old => old.date !== date), page].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, KEEP);
        });
    }
    async function keep() {
        const page = imprint(compose()), old = find(page.date), words = old?.words;
        const next = JSON.parse(JSON.stringify({ ...page, ...(words && { words }) }));
        if (JSON.stringify(old) !== JSON.stringify(next)) await put(page.date, now => ({ ...next, ...(now.words && { words: now.words }) }));
    }

    // —— 主脑写的几句
    function describe(page) {
        const from = item => item.life ? `（在「${item.life}」）` : '';
        const plan = item => (item.kind === 'anniversary' ? `纪念日：${item.text}` : `和${item.lifeId === BRAIN ? '主脑' : item.who}说好：${item.text}`) + [item.when, item.where].filter(Boolean).map(text => '，' + text).join('') + from(item);
        const mail = { coming: item => `${item.who}的信在路上，${item.when}到`, waiting: item => `${item.who}的信已经送到门口`, landed: item => `${item.who}的信到了，还没拆`, postcard: item => `${item.who}寄来的明信片到了，还没看`,
            diary: item => `${item.who}把交换日记还回来了，还没翻开`, 'diary-coming': item => `${item.who}今天会把交换日记还回来` };
        const { weather } = page;
        return [`日子：${page.date} ${page.weekday}，${page.notes.join('，')}`,
            weather && `天气：${weather.city}，${weather.text}，${weather.lo}° 到 ${weather.hi}°`,
            ...page.today.map(item => `今天：${plan(item)}`), ...page.soon.map(item => `${item.day}：${plan(item)}`),
            ...page.night.map(item => `昨晚：${item.who}找过 <user>，${item.count} 条，最后一条在 ${item.when}：「${item.text}」${item.unread ? '，还没看' : ''}${from(item)}`),
            ...page.mail.map(item => `信：${mail[item.type](item)}${from(item)}`)].filter(Boolean).join('\n');
    }
    /** 没开「看各段人生的近况」时，主脑只拿得到日子、天气和跟它自己说好的事。 */
    const own = item => item.lifeId === BRAIN;
    const hidden = page => !brain.api.get().archives && PARTS.some(key => page[key].some(item => !own(item)));
    const visible = page => brain.api.get().archives ? page : { ...page, ...Object.fromEntries(PARTS.map(key => [key, page[key].filter(own)])) };
    function buildMessages(page) {
        const settings = getSettings(), profile = brain.api.get(), userLabel = profile.callMe || '对方';
        const past = pages().filter(old => old.date !== page.date && old.words?.length).slice(0, 3).map(old => `- ${old.words.join(' ')}`).join('\n');
        const { contacts, threads } = scope.getPhoneState();
        const recent = threads[BRAIN].hotMessages.filter(msg => !QUIET.has(msg.kind)).slice(-12).map(msg => messageLine(msg, contacts[BRAIN].name, userLabel)).join('\n');
        return assembleRequest(settings, 'morning', {
            ...brain.self(),
            identity: tpl => tpl('morning_identity'),
            past: tpl => past && tpl('morning_past', { content: past }),
            transcript: () => labeled(settings, 'transcript', recent, '\n'),
            task: tpl => tpl('morning_task', { amount: promptAmount({ ...settings, rules: { promptProfile: { amount: amount() } } }, 'morning') }),
            input: tpl => tpl('morning_page', { clock: zone().clock, content: describe(visible(page))
                + (hidden(page) ? '\n（各段人生里的约定、来信和昨晚的消息也印在页上，主脑没被允许看，别猜，也别说今天空着。）' : '') }),
        }, { charName: contacts[BRAIN].name, userName: userLabel }).messages;
    }
    async function compile(job) {
        try {
            await brain.ensure();
            job.controller.signal.throwIfAborted();
            if (!subApi.status({ manual: false }).configured) throw new LiveError('unconfigured', '这里要先接好模型，去设置里接一下');
            const page = compose();
            const result = await subApi.request({ messages: buildMessages(page), signal: job.controller.signal, purpose: 'live-morning', priority: 'interactive', manual: false });
            job.controller.signal.throwIfAborted();
            const words = parseWords(result.text);
            if (!words.length) throw new LiveError('empty', '没有收到内容，再试一次');
            // 存进动笔那天的那页，哪怕写完时已经过了零点
            await put(job.date, old => ({ ...(old.weekday ? old : imprint(page)), words }));
            return words;
        } catch (error) {
            if (job.controller.signal.aborted) throw new LiveError('cancelled', '先不写了');
            failed = { date: job.date, kind: error?.kind ?? '', message: error?.message || '没有写成，再试一次' };
            throw error;
        }
    }

    const api = {
        /** 主屏要不要放那一行：上午，今天还没看过。 */
        offer() {
            if (!kernel.isEnabled() || [null, undefined, BRAIN].includes(store.getLifeId())) return false;
            const { hour, dateStr } = zone();
            return hour >= OFFER[0] && hour < OFFER[1] && opened !== dateStr && !find(dateStr);
        },
        /** 今天这页，现算；没到的信只有大概几时。 */
        today() {
            const page = compose(), { date } = page;
            return { ...named(page), words: [...(find(date)?.words ?? [])], hidden: hidden(page), by: brain.api.get().name, amount: amount(),
                busy: running?.date === date, error: failed?.date === date ? { kind: failed.kind, message: failed.message } : null };
        },
        /** 能往回翻的几页，新的在前，不含今天。 */
        past: () => pages().filter(page => page.date !== zone().dateStr).map(({ date, month, day, weekday }) => ({ date, month, day, weekday })),
        page(date) {
            const page = find(date);
            if (!page) return null;
            const list = value => (Array.isArray(value) ? value : []);
            return structuredClone(named({ ...page, by: brain.api.get().name, notes: list(page.notes), words: list(page.words).map(String), ...Object.fromEntries(PARTS.map(key => [key, list(page[key]).filter(plain)])) }));
        },
        /** 翻开今天这页：记下看过了。开着「自动写」又是当天头一回，就顺手请主脑写。 */
        async open() {
            if (!recording()) return;
            const { dateStr: date } = zone(), first = opened !== date && !find(date);
            opened = date;
            try { await brain.ensure(); await keep(); } catch (error) { logger.warn?.('[蓝图Live] 今天这页没存上', error); }
            if (!first || !kernel.isEnabled()) return;
            bus.emit('feats:did', { act: 'morning' });
            if (brain.api.get().morning) void api.write().catch(() => {});
        },
        /** 天气照天气页的规矩取：有新鲜缓存就不联网，关了天气也不取。 */
        async weather() {
            const city = getSettings().location?.city;
            if (!city || !kernel.isEnabled() || weatherToday(zone().dateStr)) return;
            await ctx.weather.fetchCityWeather(city);
            if (!weatherToday(zone().dateStr)) return;
            if (recording() && find(zone().dateStr)) await keep().catch(error => logger.warn?.('[蓝图Live] 今天这页没存上', error));
            changed();
        },
        /** 请主脑写今天的几句：正在写就等那一次，写过就不再请求。 */
        write() {
            const { dateStr: date } = zone();
            if (running) return running.done;
            const have = find(date)?.words;
            if (have?.length) return Promise.resolve([...have]);
            try {
                kernel.guard();
                if (host.storage?.readOnly) throw new LiveError('rejected', '手机已在另一个窗口打开，请去那边写');
            } catch (error) { return Promise.reject(error); }
            const job = { date, controller: new AbortController() }, untrack = kernel.requests.track(job.controller);
            failed = null;
            running = job;
            job.done = compile(job).finally(() => { untrack(); if (running === job) running = null; changed(); });
            changed();
            return job.done;
        },
        cancel: () => running?.controller.abort(new LiveError('cancelled', '先不写了')),
        /** 以后多说点 / 少说点。返回调完的档位；已经到头就原样返回。 */
        async tune(more) {
            kernel.guard();
            const before = amount(), next = AMOUNTS[Math.max(0, Math.min(2, AMOUNTS.indexOf(before) + (more ? 1 : -1)))];
            if (next === before) return { amount: before, moved: false };
            await brain.ensure();
            await scope.mutatePhone(phone => { phone.morning = { ...(plain(phone.morning) && phone.morning), amount: next }; });
            changed();
            return { amount: next, moved: true };
        },
    };
    bus.on('brain:changed', ({ restored } = {}) => { if (restored) { api.cancel(); failed = null; opened = ''; } });

    return {
        api,
        /** 主脑聊天时记得自己今天写过什么。 */
        told: () => (find(zone().dateStr)?.words ?? []).join('\n'),
        module: { id: 'morning', activate() {}, deactivate() { running?.controller.abort(new LiveError('cancelled', '已关闭')); failed = null; opened = ''; } },
    };
}
