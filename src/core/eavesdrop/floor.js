// 正文手机里没有用户的群。看一次写一条 `peek:look:` 记录：消息和「会不会被发现」都在里面，跟着楼层回退、换候选。
// 编号以 peek: 开头，不算一轮，不挡私聊重抽。
import { clockText } from '../../memory/relative-time.js';
import { chatStickers } from '../../stickers/sent.js';
import { LiveError } from '../errors.js';
import { reject, uuid } from '../floor/floor-context.js';
import { roundsOf } from '../floor/floor-state.js';
import { myNet } from '../net-name.js';
import { readLook, speakersOf } from './reply.js';
import { afterLook, groupAlarm, groupAsk } from './trace.js';

const watchOf = (replay, groupId) => replay.events.findLast(e => e.watch?.groupId === groupId)?.watch.record ?? null;

/** 这一轮要带的：没有用户的群里有人起疑；或者起疑之后，私聊里来问一句。没被发现就是空的。 */
export function floorWatchNotice(replay, { settings, group, threadId, rooms, contacts, aliasOf, input = [] }) {
    if (group) return group.withUser === false ? groupAlarm(settings, watchOf(replay, group.id), group.participantIds, id => contacts[id]?.name) : '';
    const now = new Set(input.map(m => m.id));
    const asked = (members, since) => replay.messages.some(m => m.from === 'me' && m.visibility !== 'group' && !now.has(m.id) && m.createdAt >= since && members.includes(aliasOf(m.threadId)));
    return groupAsk(settings, Object.values(rooms).filter(room => {
        const trace = room.withUser === false && room.participantIds.includes(threadId) && watchOf(replay, room.id)?.trace;
        return trace && trace.stage === 'group' && !asked(room.participantIds, trace.at);
    }).map(room => room.name));
}

export function createFloorLook(floor, position, { toPhoneMessage }, { promptFor }) {
    const { ctx, host, kernel, clock, stickers, offsetMinutes, session, state, changed, release, subApi, getSettings } = floor;
    const { scope, status, aliasOf, timeAt } = position;
    const fresh = new Map(); // 群 → 还没看过的最后一条；只为列表上的小点，不进存档

    function blocked() {
        const st = status();
        if (!st.gated) return st.note || '请先打开正文里的手机';
        if (st.historical) return '回看旧楼时只能看，回到最新楼再接着看';
        if (st.generating) return '正文正在写，写完再来看';
        if (state.pending) return '本楼手机正在处理上一项操作';
        return st.readOnly ? st.note || '这一楼现在只能看' : '';
    }

    async function look(id, signal) {
        const why = blocked();
        if (why) throw reject(why);
        if (state.pending) throw reject('本楼手机正在处理上一项操作');
        const s = scope({ threadId: id });
        if (s?.group?.withUser !== false) throw new LiveError('unknown', '找不到这个群');
        if (s.snapshot?.floorIndex !== s.index) throw reject('只有当前剧情最新正文楼可以操作手机');
        const controller = new AbortController(), stop = () => controller.abort(signal.reason);
        signal.addEventListener('abort', stop, { once: true });
        state.pending = controller; // 换楼、换候选、关总开关时由楼层那边统一掐断
        try {
            const { prompt } = promptFor(s, []);
            if (ctx.budgetTokens > 0 && prompt.meta.overBudget) throw reject('内容超出手机提示词预算');
            const result = await subApi.request({ messages: prompt.messages, maxTokens: ctx.maxTokens, purpose: 'eavesdrop', priority: 'interactive', manual: true, signal: controller.signal });
            controller.signal.throwIfAborted();
            const replay = session.read({ through: s.index, limit: getSettings().rules.phoneHistoryLimit });
            const history = replay.messages.filter(m => aliasOf(s, m.threadId) === id).map(m => toPhoneMessage(m, s));
            const view = ctx.getComposedState(s.chatId), now = clock.now(), time = timeAt(s.rows, s.index, roundsOf(s.row)).text;
            const messages = readLook(result.text, { group: prompt.group, contacts: view.contacts, stickers: stickers && chatStickers(stickers, null, history), history, now, newId: uuid,
                myNames: [prompt.meta.userLabel, myNet(view)], stamp: { threadId: id, displayTime: clockText(now, offsetMinutes), ...(time && { storyTime: time }) } });
            if (!messages.length) throw new LiveError('empty', '这次没写成，再点一下重试');
            const told = prompt.meta.blocks.some(b => b.id === 'peek_notice' && !b.empty);
            const record = afterLook(watchOf(replay, id), { id: uuid(), members: prompt.group.participantIds, speakers: speakersOf(messages), now, told });
            const saved = await session.commit(s.snapshot, { type: 'event', entry: { id: 'peek:look:' + uuid(), messages, events: [{ id: uuid(), watch: { groupId: id, record } }] } }, { keepSummary: true });
            if (!saved.ok) throw reject(saved.reason === 'save-failed' ? '没有存上，原来的记录还在，请稍后再试' : '楼层或候选已变化，这次的内容没有存');
            fresh.set(id, messages.at(-1).id);
            changed();
        } catch (error) {
            if (controller.signal.aborted && !signal.aborted) throw reject('楼层、候选或开关已变化，这次的内容没有存');
            throw error;
        } finally {
            signal.removeEventListener('abort', stop);
            if (state.pending === controller) state.pending = null;
            release();
        }
    }

    return {
        blocked, look,
        place: () => 'story:' + JSON.stringify([host.getChatId?.(), kernel.isEnabled() && status().swipeId]),
        unread: id => Number(fresh.has(id) && ctx.getComposedState().threads[id]?.hotMessages.some(m => m.id === fresh.get(id)) || 0),
        async seen(id) { fresh.delete(id); },
    };
}
