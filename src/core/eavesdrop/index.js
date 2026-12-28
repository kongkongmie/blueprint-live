// 偷窥：没有用户的群，单独列出来，只能看。点一次请求一次，不自动、不定时。
// 人生的写回在 life.js，正文手机的在 floor.js，会不会被发现在 trace.js。
import { LiveError, normalizeError } from '../errors.js';
import { createLifeLook } from './life.js';

export const isQuietGroup = contact => contact?.kind === 'group' && contact.withUser === false;

export function createEavesdrop(ctx) {
    const { store, kernel, bus, getComposedState } = ctx;
    const life = createLifeLook(ctx);
    const running = new Map(), errors = new Map();
    const side = () => (store.getLifeId() == null ? ctx.floor.look : life);
    const keyOf = id => JSON.stringify([side().place(), id]);
    const emit = id => bus.emit('eavesdrop:changed', { id });
    bus.on('context:changed', () => stop(() => true));
    bus.on('chat:switched', () => stop(job => job.lifeId == null));
    const rooms = () => Object.values(getComposedState().contacts).filter(isQuietGroup);
    const stop = (match, reason = '已取消') => { for (const job of running.values()) if (match(job)) job.controller.abort(new LiveError('cancelled', reason)); };

    async function run(id, key, job) {
        try {
            await job.side.look(id, job.controller.signal);
        } catch (error) {
            const known = normalizeError(error, { signal: job.controller.signal });
            if (!job.controller.signal.aborted) errors.set(key, known.message);
            throw known;
        } finally {
            running.delete(key);
            emit(id);
        }
    }

    const api = {
        /** 群列表，刚有动静的在前。 */
        list() {
            const { threads } = getComposedState();
            return rooms().map(({ id, name, participantIds, reason = '', addedAt = 0 }) => {
                const last = (threads[id]?.hotMessages ?? []).findLast(m => !m.displayHidden && m.kind !== 'retracted') ?? null;
                return { id, name, participantIds, reason, last, lastAt: last?.createdAt ?? addedAt, unread: side().unread(id) };
            }).sort((a, b) => b.lastAt - a.lastAt);
        },
        status(id) {
            const key = keyOf(id), note = kernel.isEnabled() ? side().blocked() : '蓝图 Live 已关闭';
            return { busy: running.has(key), error: errors.get(key) ?? '', canLook: !note, note };
        },
        /** 再看一会儿：接着往下写一段。同一个群同时只问一次。 */
        look(id) {
            kernel.guard();
            const note = side().blocked();
            if (note) return Promise.reject(new LiveError('rejected', note));
            if (!rooms().some(c => c.id === id)) return Promise.reject(new LiveError('unknown', '找不到这个群'));
            const key = keyOf(id), now = running.get(key);
            if (now) return now.done;
            const job = { id, side: side(), lifeId: store.getLifeId(), controller: new AbortController() };
            errors.delete(key);
            running.set(key, job);
            job.done = run(id, key, job);
            emit(id);
            return job.done;
        },
        cancel: id => stop(job => job.id === id && job.lifeId === store.getLifeId()),
        async seen(id) {
            if (!side().unread(id)) return;
            await side().seen(id);
            emit(id);
        },
    };
    kernel.registerModule({ id: 'eavesdrop', activate() {}, deactivate: () => stop(() => true, 'Live 已关闭'), dispose: () => stop(() => true) });

    return {
        // 这类群不进消息列表、通讯录、未读和通知：别处拿到的名单里都没有它。
        api: { eavesdrop: api, getContacts: () => Object.values(getComposedState().contacts).filter(c => !isQuietGroup(c)) },
        async stopLife(lifeId) {
            const jobs = [...running.values()].filter(job => job.lifeId === lifeId);
            stop(job => jobs.includes(job), '线下模式进行中');
            await Promise.allSettled(jobs.map(job => job.done));
        },
        /** 群要变了：先停下在途的那次，免得写回一份旧名单。 */
        async drop(id) {
            const jobs = [...running.values()].filter(job => job.id === id);
            stop(job => jobs.includes(job), '群里有变动');
            await Promise.allSettled(jobs.map(job => job.done));
        },
        withAsk(notice, phone, contactId) {
            const { text, groups } = life.ask(phone, contactId);
            return text ? { ...notice, rooms: groups, text: [notice.text, text].filter(Boolean).join('\n') } : notice;
        },
        asked: (phone, notice) => life.asked(phone, notice.rooms),
    };
}
