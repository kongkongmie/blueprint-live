// 查手机：进门一次请求，每开一个新 App 一次请求；回头再看没有新事就不请求。没有后台请求。
// 人生和纯手机好友的记录存在联系人上，正文里的手机存在楼层里（src/core/floor-peek.js），两边同一份结构。
import { LiveError } from '../core/errors.js';
import { myNet } from '../core/net-name.js';
import { clockText } from '../memory/relative-time.js';
import { describeMessagePlain, quoteText } from '../memory/message-format.js';
import { createThread, makeId } from '../storage/schema.js';
import { readReplyMetadata } from '../transport/adapters/reply-metadata.js';
import { appOf, appsOf, sameName } from './peek-apps.js';
import { hasSecret, SECRET_BOOK, SECRET_SEEN, shownRows } from './peek-books.js';
import { parsePage, parseVisit } from './peek-output.js';
import { buildPageRequest, buildVisitRequest, spotLines } from './peek-prompt.js';
import { addNoteLine, applyPage, applyVisit, cardOf, changeRemark, isStale, markDraftSent, markSeen, pickSpot, readThread } from './peek-record.js';
import { readPeekSources, sentDM } from './peek-sources.js';
import { aftermath } from './peek-traces.js';

import { storyChatKey } from '../core/story-chat-key.js';

const reject = message => { throw new LiveError('rejected', message); };
const chatKey = contact => storyChatKey(contact?.homeChat) ?? '';
const stored = (contact, key = chatKey(contact)) => (Object.hasOwn(contact?.peek ?? {}, key) && contact.peek[key]?.pages ? contact.peek[key] : null);
const written = (value, limit, name) => {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (!text) reject(`${name}不能为空`);
    if (Array.from(text).length > limit) reject(`${name}最多 ${limit} 个字`);
    return text;
};

export function createPeekService(ctx, random = Math.random) {
    const { host, store, clock, bus, kernel, getSettings, getComposedState, subApi, offsetMinutes } = ctx;
    const requests = new Map();
    const userName = () => ctx.me().name || '用户';
    const emit = (op, contactId, key) => bus.emit('peek:changed', { op, contactId, chatId: key || null });
    // 同层接管的联系人，记录跟当前楼层与候选走。
    const floorFor = contactId => (store.getLifeId() == null && ctx.floor?.peek.owns(contactId) ? ctx.floor.peek : null);

    function target(contactId) {
        kernel.guard();
        const phone = store.getPhoneState();
        const contact = Object.hasOwn(phone.contacts, contactId) ? getComposedState().contacts[contactId] : null;
        if (!contact || phone.threads[contactId]?.kind === 'group') reject('找不到可查手机的私聊联系人');
        const layer = floorFor(contactId);
        return { contactId, contact, storyKey: storyChatKey(host.getHomeChatRef?.()), key: chatKey(contact), layer, lifeId: store.getLifeId(), place: layer?.signature() ?? '' };
    }
    const recordOf = ({ contactId, layer, key }) => (layer ? layer.entry(contactId) : stored(store.getPhoneState().contacts[contactId], key));
    const talkOf = ({ contactId, layer }) => sentDM((layer ? getComposedState() : store.getPhoneState()).threads[contactId], contactId);

    /** 在最新的记录上改。fn 返回新记录；返回空就不写。act 是要带进正文纪事的那句，message 是替 TA 发出的那条。 */
    async function update(t, fn, extra = {}) {
        if (t.layer) {
            const next = fn(structuredClone(t.layer.entry(t.contactId)));
            if (next) await t.layer.save(t.contactId, next, t.place, extra);
            return next;
        }
        return store.mutatePhone(phone => {
            kernel.guard();
            const contact = phone.contacts[t.contactId];
            if (storyChatKey(host.getHomeChatRef?.()) !== t.storyKey || store.getLifeId() !== t.lifeId || !contact || chatKey(contact) !== t.key) reject('聊天已切换，请重新打开查手机');
            const next = fn(structuredClone(stored(contact, t.key)));
            if (!next) return null;
            contact.peek = { ...contact.peek, [t.key]: next };
            if (extra.message) (phone.threads[t.contactId] ??= createThread(t.contactId)).hotMessages.push(extra.message);
            return next;
        });
    }

    function snapshot(contactId) {
        const contact = getComposedState().contacts[contactId];
        if (!contact) return null;
        const t = { contactId, key: chatKey(contact), layer: floorFor(contactId) };
        const record = recordOf(t);
        if (!record) return null;
        const { spots: _spots, leads: _leads, traces: _traces, place, ...view } = structuredClone(record);
        const secret = hasSecret(getSettings(), contact), notes = view.pages.notes;
        if (notes) notes.rows = shownRows(notes.rows, secret);
        // 无用户群的记录是同一份手机消息，不能让第二次模型生成另一版。
        const threadsPage = view.pages.messages;
        if (threadsPage) {
            const phone = getComposedState();
            const groups = Object.values(phone.contacts).filter(g => g.kind === 'group' && g.withUser === false && g.participantIds?.includes(contactId));
            const actual = groups.map(group => ({ id: 'real-group:' + group.id, name: group.name,
                lines: (phone.threads[group.id]?.hotMessages ?? []).filter(m => !m.displayHidden && m.kind !== 'retracted' && (!m.plotMembers || m.plotMembers.includes(contactId))).slice(-40)
                    .map(m => ({ from: m.speaker || phone.contacts[m.from]?.name || '群成员', text: describeMessagePlain(m) })),
                unread: 0, visit: view.visits,
            })).filter(row => row.lines.length);
            threadsPage.rows = [...actual, ...threadsPage.rows.filter(row => !groups.some(g => [g.name,...(g.formerNames ?? [])].some(name => sameName(name,row.name))))];
        }
        const talk = talkOf(t);
        const visible = talk.filter(m => !m.displayHidden && !m.draft).slice(-40);
        const byId = new Map(visible.map(m => [m.id, m]));
        return {
            ...view, secret, apps: appsOf(record).map(({ key, name, form }) => ({ key, name, form })),
            stale: isStale(record, { now: clock.now(), talked: talk.length, place: t.layer?.signature() ?? '' }),
            readOnly: !!t.layer?.readOnly(),
            messages: visible.map(source => {
                const { innerVoice, vision, ...msg } = structuredClone(source);
                if (msg.kind === 'retracted') {
                    msg.retracted = {};
                    delete msg.text;
                }
                return { msg, quote: quoteText(byId.get(msg.quoteId)), id: msg.id, mine: msg.from === 'me', text: describeMessagePlain(msg), byUser: !!msg.byUser,
                time: msg.displayTime || msg.storyTime || (msg.createdAt != null ? clockText(msg.createdAt, offsetMinutes) : '') };
            }),
        };
    }

    async function ask(t, build, parse) {
        t.layer?.assertWritable();
        const chatId = host.getChatId?.(), user = userName();
        const assertSame = () => {
            if (storyChatKey(host.getHomeChatRef?.()) !== t.storyKey || host.getChatId?.() !== chatId || store.getLifeId() !== t.lifeId || target(t.contactId).key !== t.key) reject('聊天已切换，请重新打开查手机');
        };
        const sources = await readPeekSources(ctx, { ...t, chatId, user, assertSame });
        assertSame();
        const { messages } = build({ ...sources, user, charName: t.contact.name });
        const result = await subApi.request({ messages, purpose: 'peek', priority: 'interactive', manual: t.lifeId !== 'brain', forceSubApi: t.lifeId === 'brain' });
        assertSame();
        const parsed = parse(result.text, { truncated: /^(length|max_tokens)$/i.test(readReplyMetadata(result).finishReason ?? '') });
        if (!parsed.ok) reject('这次没写成，再点一下重试');
        return parsed;
    }

    /** 同一件事同时只问一次。 */
    function once(id, run) {
        const pending = requests.get(id);
        if (pending) return pending;
        const work = run().finally(() => requests.delete(id));
        requests.set(id, work);
        return work;
    }

    async function visit(t) {
        const before = recordOf(t), settings = getSettings(), spot = pickSpot(before, spotLines(settings), random);
        const parsed = await ask(t, input => buildVisitRequest(settings, { ...input, record: before, spot }), parseVisit);
        await update(t, previous => applyVisit(previous, parsed, { now: clock.now(), place: t.place, talked: talkOf(t).length, spot }));
        emit('generate', t.contactId, t.key);
    }

    async function page(t, appKey) {
        const record = recordOf(t), settings = getSettings(), secret = hasSecret(settings, t.contact);
        const parsed = await ask(t, input => buildPageRequest(settings, { ...input, record, appKey, secret, brain: !!t.contact.isBrain }),
            (raw, options) => parsePage(raw, appOf(record, appKey).form, { ...options, books: secret && appKey === 'notes' }));
        const net = myNet(getComposedState());
        const own = name => [userName(), net, recordOf(t)?.remark.text, record.remark.text, record.remark.was?.text, '用户', '我', '你', '<user>', '{{user}}'].some(alias => sameName(alias, name));
        await update(t, latest => {
            if (!latest || latest.visits !== record.visits) reject('手机里的内容已经变了，请重新打开');
            return applyPage(latest, appKey, parsed, { now: clock.now(), others: name => !own(name) });
        });
        emit('page', t.contactId, t.key);
    }

    async function change(contactId, op, fn, extra) {
        const t = target(contactId);
        t.layer?.assertWritable();
        if (!recordOf(t)) reject('先打开 TA 的手机');
        const done = await update(t, record => (fn(record) ? record : null), extra);
        if (done) emit(op, contactId, t.key);
        return done;
    }

    return {
        api: {
            get: snapshot,
            /** 打开手机。没有新事就直接看上次的；fresh = 特意再看一眼有没有新动静。 */
            async enter(contactId, { fresh = false } = {}) {
                const t = target(contactId), now = snapshot(contactId);
                if (t.layer?.readOnly() || now && !fresh && !now.stale) return now;
                await once(JSON.stringify([contactId, t.key, t.place]), () => visit(t));
                return snapshot(contactId);
            },
            /** 点开一个 App。这趟已经写过的不再请求。 */
            async open(contactId, appKey) {
                const t = target(contactId), record = recordOf(t);
                if (!record || !appOf(record, appKey)) reject('这部手机里没有这个 App');
                const ready = record.pages[appKey]?.visit === record.visits;
                if (t.layer?.readOnly()) return snapshot(contactId);
                if (!ready) await once(JSON.stringify([contactId, t.key, t.place, appKey]), () => page(t, appKey));
                else if (!record.seen.includes(appKey)) await change(contactId, 'view', latest => markSeen(latest, appKey));
                return snapshot(contactId);
            },
            /** 点开一个别人的会话；有未读的会留下痕迹。 */
            async read(contactId, threadId) {
                const t = target(contactId);
                if (String(threadId).startsWith('real-group:')) return snapshot(contactId);
                if (!t.layer?.readOnly()) await change(contactId, 'view', record => readThread(record, threadId, clock.now()));
                return snapshot(contactId);
            },
            /** 翻开藏起来的那本。不请求，只记下看过了，TA 才接得上。 */
            async openSecret(contactId) {
                const t = target(contactId), record = recordOf(t);
                if (!t.layer?.readOnly() && record?.seen.includes('notes') && !record.seen.includes(SECRET_SEEN)) await change(contactId, 'view', latest => markSeen(latest, SECRET_SEEN));
                return snapshot(contactId);
            },
            /** 替 TA 把草稿发出去：真的成为聊天里的一条。 */
            async sendDraft(contactId) {
                const t = target(contactId), draft = recordOf(t)?.draft, now = clock.now();
                if (!draft || draft.sent) reject('没有要发的草稿');
                const stamp = ctx.floor?.storyTime?.()?.text;
                const message = { id: makeId('msg', now), from: contactId, kind: 'text', text: draft.text, byUser: true, createdAt: now,
                    displayTime: clockText(now, offsetMinutes), deliveryState: 'sent', visibility: 'private', markedForStory: false, origin: 'live',
                    ...(t.layer && stamp && { storyTime: stamp }) };
                await change(contactId, 'touch', record => markDraftSent(record, now), { message, act: `替 TA 发了“${draft.text}”` });
                bus.emit('message:added', { threadId: contactId, msgId: message.id });
                return snapshot(contactId);
            },
            async setRemark(contactId, value) {
                const text = written(value, 20, '备注');
                if (recordOf(target(contactId))?.remark.text === text) return snapshot(contactId);
                await change(contactId, 'touch', record => (changeRemark(record, text, clock.now()), true), { act: `把给自己的备注改成“${text}”` });
                return snapshot(contactId);
            },
            async addLine(contactId, rowId, value) {
                const text = written(value, 80, '这一行');
                const secret = recordOf(target(contactId))?.pages.notes?.rows.some(row => row.id === rowId && row.secret);
                const done = await change(contactId, 'touch', record => addNoteLine(record, rowId, text, clock.now()), { act: `在${secret ? SECRET_BOOK : '备忘录'}里添了一行“${text}”` });
                if (!done) reject('这条备忘录已经不在了');
                return snapshot(contactId);
            },
            /** 截一条下来：放进输入框「拿去问 TA」，或写进正文。 */
            card(contactId, ref) {
                const contact = store.getPhoneState().contacts[contactId];
                const record = contact && recordOf({ contactId, key: chatKey(contact), layer: floorFor(contactId) });
                const card = record && cardOf(record, ref);
                return card ? { ref, label: `从 TA 手机里截的${card.app}`, app: card.app, text: Array.from(card.text).slice(0, 160).join('') } : null;
            },
            onChange: handler => bus.on('peek:changed', handler),
        },
        /** 下一次回信要带的：刚发现的痕迹，加上手机里确有的事。 */
        readNotice(contact) {
            const record = stored(contact), left = (record?.traces ?? []).filter(trace => !trace.told);
            return { key: chatKey(contact), ids: left.map(trace => trace.id), caught: left.some(trace => trace.kind !== 'unread'),
                text: aftermath(getSettings(), record, left, clock.now()) };
        },
        consumeNotice(contact, notice) {
            for (const trace of stored(contact, notice.key)?.traces ?? []) if (notice.ids.includes(trace.id)) trace.told = true;
        },
    };
}
