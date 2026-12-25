import { newId } from './uuid.js';
import { renderPeekNotice } from '../memory/prompts.js';
// 同层查手机：生成结果、放回与坦白都是本层 `peek:` 记录，只认当前楼层与候选上的内容。
// 翻过哪些分区记在聊天里（按缓存 id），换缓存就自然清零。
import { clockText } from '../memory/relative-time.js';
import { PEEK_LABELS } from '../peek/peek-protocol.js';
import { LiveError } from './errors.js';

const reject = message => new LiveError('rejected', message);
const uuid = () => newId();

/** 角色还没回应过的「翻手机被发现」；之后用户又发过消息就算带到了。 */
export function pendingPeekNotice(replay, threadId, settings) {
    const last = Math.max(0, ...replay.messages.filter(m => m.threadId === threadId && m.from === 'me').map(m => m.createdAt ?? 0));
    const sections = new Set(replay.events.filter(e => e.peek?.contactId === threadId && e.peek.noticed && e.peek.at >= last)
        .flatMap(e => e.peek.sections));
    return renderPeekNotice(settings, [...sections].map(key => PEEK_LABELS[key]));
}

export function createFloorPeek({ kernel, clock, store, session, feed, scope, storyTime, changed, locked, whenFree, offsetMinutes }) {
    const owns = contactId => {
        const st = feed.active();
        return !!st && st.threadIds.includes(contactId) && !scope({ threadId: contactId })?.group;
    };

    function current(contactId) {
        const st = feed.active();
        if (!st) return null;
        const ops = session.read({ through: st.floorIndex, limit: 0 }).events
            .filter(e => e.floorIndex === st.floorIndex && e.peek?.contactId === contactId).map(e => e.peek);
        const at = ops.findLastIndex(op => op.op === 'cache');
        if (at < 0) return null;
        const cache = ops[at];
        const viewed = store.getChatState(st.chatId).floorPeek?.[cache.id] ?? [];
        return { id: cache.id, at: cache.at, sections: cache.sections, viewed: [...viewed],
            returned: !viewed.length && ops.slice(at + 1).some(op => op.op === 'return') };
    }

    function setViewed(st, id, viewed) {
        return store.mutateChat(chat => {
            const all = { ...chat.floorPeek, [id]: viewed };
            chat.floorPeek = Object.fromEntries(Object.entries(all).slice(-40));
        }, st.chatId);
    }

    async function commit(expected, entry, prune = []) {
        await whenFree();
        const st = feed.writable();
        if (feed.signature() !== expected) throw reject('剧情已经变化，本次查手机结果已放弃');
        const snapshot = session.current();
        if (snapshot?.floorIndex !== st.floorIndex) throw reject('只有当前剧情最新正文楼可以操作');
        await locked(async () => {
            const saved = await session.commit(snapshot, { type: 'event', prune, entry });
            if (!saved.ok) throw reject('查手机记录保存失败，原记录已保留，请稍后再试');
        });
        changed();
    }

    async function save(contactId, sections, expected) {
        const prefix = `peek:cache:${contactId}:`;
        const st = feed.writable();
        const floor = session.read({ through: st.floorIndex, limit: 0 }).events
            .filter(e => e.floorIndex === st.floorIndex && e.entryId.startsWith(prefix));
        const previous = current(contactId);
        const id = uuid();
        await commit(expected, { id: prefix + id, events: [{ id: uuid(), peek: {
            op: 'cache', contactId, id, at: clock.now(), sections,
        } }] }, floor.map(e => e.entryId));
        if (previous?.viewed.length) await setViewed(st, id, previous.viewed);
    }

    async function markViewed(contactId, section) {
        const st = feed.active();
        const entry = current(contactId);
        if (!entry || st.historical || entry.viewed.includes(section)) return false;
        await setViewed(st, entry.id, [...entry.viewed, section]);
        return true;
    }

    /** decide(viewed) 返回是否被察觉。历史楼直接放回，不写任何记录。 */
    async function putBack(contactId, { confess, decide }) {
        const st = feed.active();
        const entry = current(contactId);
        if (!entry || st.historical || (entry.returned && !confess)) return null;
        kernel.guard();
        const noticed = !confess && entry.viewed.length > 0 && decide();
        const now = clock.now();
        const msgId = confess ? uuid() : null;
        const time = storyTime()?.text;
        await commit(feed.signature(), {
            id: 'peek:return:' + uuid(),
            events: [{ id: uuid(), peek: { op: 'return', contactId, sections: entry.viewed, noticed, at: now } }],
            ...(confess && { messages: [{
                id: msgId, threadId: contactId, threadName: scope({ threadId: contactId })?.thread.name, from: contactId,
                speaker: '系统', kind: 'system_note', text: '你告诉 TA 你看过 TA 的手机', createdAt: now,
                displayTime: clockText(now, offsetMinutes), visibility: 'private', ...(time && { storyTime: time }),
            }] }),
        });
        await setViewed(st, entry.id, []);
        return { noticed, confessed: !!confess, msgId };
    }

    return { owns, entry: current, save, markViewed, putBack, assertWritable: () => feed.writable(), signature: () => feed.signature() };
}
