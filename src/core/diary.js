// 交换日记：一位联系人一本。交给 TA 的那一刻发一次请求，批注和 TA 的一页一起写好，封进 arrivals，第二天早上才还回来。
// 存档在 phone.diary[联系人] = { pages: [{ id, day, text, mood?, weather?, handedAt, backAt, readAt, notes, reply }], draft }。
import { brief } from '../memory/mail-format.js';
import { diarySignal, layoutPage, parseDiary, pastPage } from '../memory/diary-format.js';
import { resolveZoneParts } from '../realtime/clocks.js';
import { makeId } from '../storage/schema.js';
import { LiveError } from './errors.js';
import { createLifeWriter } from './life-writer.js';
import { aboutWhen } from './mail.js';

const HOUR = 3600_000, DAY = 24 * HOUR;
const LIMITS = Object.freeze({ text: 5000, mood: 8, weather: 8 });
const KIND = 'diary';

/** 几时还：下一个早上七点以后，至少隔四小时。凌晨交的当天早上就还。jitter 0–1，错开一会儿。 */
export function morningAfter(now, offsetMinutes, jitter = 0) {
    const local = now + offsetMinutes * 60_000, sinceMidnight = ((local % DAY) + DAY) % DAY;
    const seven = now - sinceMidnight + 7 * HOUR + (sinceMidnight >= 7 * HOUR ? DAY : 0);
    return { seven, at: Math.max(seven, now + 4 * HOUR) + Math.round(jitter * 50 * 60_000) };
}

export function createDiary(ctx) {
    const { clock, bus, store, me, arrivals, random = Math.random } = ctx;
    const changed = contactId => bus.emit('diary:changed', { contactId });
    const writer = createLifeWriter(ctx, { purpose: 'life-diary', changed });
    const { offset, phoneNow, leave } = writer;
    const book = (phone, contactId) => {
        const own = (phone.diary ??= {})[contactId] ??= {};
        own.pages ??= [];
        return own;
    };
    const read = contactId => phoneNow()?.diary?.[contactId] ?? {};
    const awayPage = own => own.pages?.find(page => !page.backAt);
    const clean = ({ text = '', mood = '', weather = '' } = {}) => {
        const short = (value, max) => [...String(value ?? '').replace(/\s+/g, ' ').trim()].slice(0, max).join('');
        const out = { text: String(text ?? '').replace(/\r\n?/g, '\n').slice(0, LIMITS.text) };
        if (short(mood, LIMITS.mood)) out.mood = short(mood, LIMITS.mood);
        if (short(weather, LIMITS.weather)) out.weather = short(weather, LIMITS.weather);
        return out;
    };
    const keeper = (scope, contactId) => draft => scope.mutatePhone(phone => {
        if (!phone.contacts[contactId]) return;
        if (draft) book(phone, contactId).draft = draft;
        else if (phone.diary?.[contactId]) delete phone.diary[contactId].draft;
    });
    const due = contactId => (phoneNow()?.arrivals ?? []).find(item => !item.landedAt && item.kind === KIND && item.contactId === contactId);
    const when = item => item ? aboutWhen(item.at, clock.now(), offset()) : '';

    arrivals.handle(KIND, (phone, item) => {
        const page = phone.diary?.[item.contactId]?.pages?.find(entry => entry.id === item.data.pageId);
        const { notes, reply } = item.data;
        item.data = {};
        item.openedAt = item.at;
        if (!page) return {};
        Object.assign(page, { notes, reply, backAt: item.at, readAt: 0 });
        return { msgId: leave(phone, item.contactId, item.at, { kind: 'mail', mail: { type: 'diary-back', brief: brief(reply.text),
            ...(notes.length && { notes: notes.map(note => `${note.quote ? `「${note.quote}」旁边` : '页尾'}写了：${note.text}`) }) } }) };
    });
    bus.on('arrival:landed', ({ lifeId, kind, contactId, msgId }) => {
        if (kind !== KIND) return;
        if (msgId) bus.emit('message:added', { lifeId, threadId: contactId, msgId });
        changed(contactId);
    });
    bus.on('contact:changed', ({ contactId, deleted }) => {
        if (!deleted) return;
        writer.cancel(contactId, KIND, '联系人已删除');
        arrivals.arm();
    });

    const fresh = page => !!page.backAt && !page.readAt;
    const api = {
        limits: LIMITS,
        available: () => ctx.kernel.isEnabled() && writer.inLife(store.getLifeId()),
        /** 每位联系人一本，写过的在前。 */
        books() {
            const phone = phoneNow();
            if (!phone) return [];
            return Object.values(phone.contacts).filter(c => !c.isBrain && c.kind !== 'group').map(({ id }) => {
                const own = phone.diary?.[id] ?? {}, pages = own.pages ?? [];
                return { contactId: id, count: pages.length, unread: pages.some(fresh), away: !!awayPage(own), when: when(due(id)),
                    busy: api.busy(id), draft: !!own.draft, error: own.draft?.error ?? '', at: pages.at(-1)?.handedAt ?? 0 };
            }).sort((a, b) => b.at - a.at || Number(b.draft) - Number(a.draft));
        },
        unread: () => Object.values(phoneNow()?.diary ?? {}).some(own => own.pages?.some(fresh)),
        /** 一整本。在 TA 那里的那页只有自己写的和大概几时还。 */
        get(contactId) {
            const own = read(contactId), item = due(contactId);
            return { away: !!awayPage(own), when: when(item), busy: api.busy(contactId), draft: structuredClone(own.draft ?? null),
                pages: (own.pages ?? []).map(({ notes, forgotten, ...page }) => ({ ...structuredClone(page), fresh: fresh(page), ...layoutPage(page.text, notes) })) };
        },
        busy: contactId => writer.busy(contactId, KIND),
        cancel: contactId => writer.cancel(contactId, KIND, '先不交了'),
        /** 现在交出去，大概几时还回来。 */
        estimate() { const now = clock.now(), off = offset(); return aboutWhen(morningAfter(now, off).at, now, off); },
        async read(contactId) {
            if (!(read(contactId).pages ?? []).some(fresh)) return;
            await store.scoped(store.getLifeId()).mutatePhone(phone => { for (const page of book(phone, contactId).pages) if (fresh(page)) page.readAt = clock.now(); });
            changed(contactId);
        },
        /** 写到一半离开也留着；空的就清掉。本子在 TA 那里时没有草稿可存。 */
        async saveDraft(contactId, input) {
            const own = read(contactId);
            if (!phoneNow()?.contacts?.[contactId] || api.busy(contactId) || awayPage(own)) return;
            const draft = clean(input);
            await keeper(store.scoped(store.getLifeId()), contactId)(draft.text.trim() || draft.mood || draft.weather ? draft : null);
        },
        /** 交给 TA。交出去就不能再改。 */
        async hand(contactId, input) {
            const { lifeId, contact, scope } = writer.need(contactId, '日记只能和人生里的联系人交换');
            const page = clean(input), state = scope.getPhoneState(), own = state.diary?.[contactId] ?? {};
            page.text = page.text.trim();
            if (!page.text) throw new LiveError('rejected', '这一页还是空的');
            if (awayPage(own)) throw new LiveError('rejected', '日记本还在 TA 那里，还回来再写');
            if (state.mail?.trips?.[contactId]) throw new LiveError('rejected', 'TA 还在外面，等 TA 回来再交');
            const now = clock.now(), off = offset(), { seven, at } = morningAfter(now, off, random());
            const id = makeId('page', now), names = { userLabel: me(lifeId).name || '用户', charName: contact.name };
            let msgId;
            // TA 在还本子的前一晚动笔；夜里才交的，拿到就写。
            await writer.ask({ lifeId, contactId, scope, kind: KIND, draft: page, keep: keeper(scope, contactId), at: Math.max(now, seven - 9 * HOUR), mode: 'diary',
                words: { busy: '这一页正在交给 TA', cancelled: '已取消，写的内容还在' },
                signal: userLabel => diarySignal({ userLabel, ...page }),
                mail: { past: (own.pages ?? []).filter(p => p.backAt && !p.forgotten).slice(-3).map(p => pastPage(p, names)) },
                parse(raw) { const out = parseDiary(raw); if (!out.reply) throw new LiveError('empty', 'TA 没写出自己的一页，再交一次试试'); return out; },
                commit: sealed => scope.mutatePhone(phone => {
                    const mine = book(phone, contactId);
                    if (awayPage(mine)) throw new LiveError('rejected', '日记本还在 TA 那里，还回来再写');
                    arrivals.put(phone, { kind: KIND, contactId, at, data: { pageId: id, ...sealed } });
                    mine.pages.push({ id, day: resolveZoneParts(now, { offsetMinutes: off }).dateStr, ...page, handedAt: now, backAt: 0, readAt: 0 });
                    delete mine.draft;
                    msgId = leave(phone, contactId, clock.now(), { kind: 'mail', mail: { type: 'diary-out', brief: brief(page.text) } }, 'me');
                }) });
            arrivals.arm();
            bus.emit('message:added', { lifeId, threadId: contactId, msgId });
            changed(contactId);
            return { id, when: aboutWhen(at, clock.now(), off) };
        },
        /** 撕掉一页，两个人写的一起没了。在 TA 那里的撕不了。 */
        async remove(contactId, pageId, { confirm = false } = {}) {
            if (confirm !== true) throw new LiveError('rejected', '撕掉一页需要明确确认');
            const page = read(contactId).pages?.find(entry => entry.id === pageId);
            if (!page) return;
            if (!page.backAt) throw new LiveError('rejected', '这一页还在 TA 那里，还回来再说');
            await store.scoped(store.getLifeId()).mutatePhone(phone => { const own = book(phone, contactId); own.pages = own.pages.filter(entry => entry.id !== pageId); });
            changed(contactId);
        },
    };

    return {
        api,
        /** 聊天时提醒 TA 本子在手上，只说有，不说写了什么。 */
        note(phone, contactId) {
            const item = (phone?.arrivals ?? []).find(entry => !entry.landedAt && entry.kind === KIND && entry.contactId === contactId);
            return item ? `交换日记的本子在你手上，大概${aboutWhen(item.at, clock.now(), offset())}还给<user>。<user>那页你看过了；批注和你自己那页写了什么，等<user>翻开自己看，先别说。` : '';
        },
        /** 连记忆一起清空：在 TA 手里的那页收回来当草稿，旧的留在本子里，但 TA 不再记得。 */
        forget(phone, contactId) {
            phone.arrivals = (phone.arrivals ?? []).filter(item => item.contactId !== contactId || item.kind !== KIND);
            const own = phone.diary?.[contactId];
            if (!own) return;
            const out = awayPage(own);
            if (out) {
                own.pages = own.pages.filter(page => page !== out);
                own.draft ??= clean(out);
            }
            for (const page of own.pages) page.forgotten = true;
        },
        module: { id: 'diary', activate() {}, deactivate() { writer.clear(); } },
    };
}
