// 正文里的手机：每次翻、每次动手，都把整部手机的记录存成本层一条 `peek:` 记录，取当前路径上最近的一份。
// 换候选、回退楼层自然跟着变；历史楼只读。动过手的另带一句 act 进正文纪事，只看没动的不写。
import { newId } from './uuid.js';
import { aftermath } from '../peek/peek-traces.js';
import { LiveError } from './errors.js';

const reject = message => new LiveError('rejected', message);
const isRecord = contactId => event => event.peek?.contactId === contactId && event.peek.record;

/** 下一次回信要带的。你在痕迹之后又说过话，就算 TA 已经提过了。 */
export function pendingPeek(replay, threadId, settings, now) {
    const record = replay.events.findLast(isRecord(threadId))?.peek.record;
    const last = Math.max(0, ...replay.messages.filter(m => m.threadId === threadId && m.from === 'me').map(m => m.createdAt ?? 0));
    const left = (record?.traces ?? []).filter(trace => trace.at >= last);
    return { text: aftermath(settings, record, left, now), caught: left.some(trace => trace.kind !== 'unread') };
}

/** 正文纪事里的一句：用户拿 TA 的手机做过什么。 */
export function peekNotes(replay, index) {
    return (replay.events ?? []).filter(e => e.floorIndex === index && e.peek?.act).map(e => `私聊｜用户拿着${e.peek.name}的手机，${e.peek.act}`);
}

export function createFloorPeek({ session, feed, scope, changed, locked, whenFree }) {
    const owns = contactId => {
        const st = feed.active();
        return !!st && st.threadIds.includes(contactId) && !scope({ threadId: contactId })?.group;
    };
    const events = st => session.read({ through: st.floorIndex, limit: 0 }).events;

    function entry(contactId) {
        const st = feed.active();
        return st ? events(st).findLast(isRecord(contactId))?.peek.record ?? null : null;
    }

    async function save(contactId, record, expected, { message, act } = {}) {
        await whenFree();
        const st = feed.writable();
        if (feed.signature() !== expected) throw reject('剧情已经变化，这次的手机内容没有存');
        const snapshot = session.current();
        if (snapshot?.floorIndex !== st.floorIndex) throw reject('只有当前剧情最新正文楼可以操作');
        const name = scope({ threadId: contactId })?.thread.name ?? '';
        const prefix = `peek:cache:${contactId}:`;
        // 本层更早的同类记录换掉；带着消息或纪事的那种留着，回退时要一起撤。
        const prune = events(st).filter(e => e.floorIndex === st.floorIndex && e.entryId?.startsWith(prefix)).map(e => e.entryId);
        await locked(async () => {
            const saved = await session.commit(snapshot, { type: 'event', prune, entry: {
                id: (act ? `peek:act:${contactId}:` : prefix) + newId(),
                events: [{ id: newId(), peek: { contactId, name, record, ...(act && { act }) } }],
                ...(message && { messages: [{ ...message, threadId: contactId, threadName: name, speaker: name }] }),
            } });
            if (!saved.ok) throw reject('手机内容没有存上，原来的记录还在，请稍后再试');
        });
        changed();
    }

    return { owns, entry, save, assertWritable: () => feed.writable(), signature: () => feed.signature(),
        readOnly: () => { const st = feed.active(); return !!st && (st.historical || st.readOnly); } };
}
