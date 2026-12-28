// 聊天记录的删除、清空与分支。只管人生里的单聊、群聊和主脑；正文同层手机跟着楼层走，那边用隐藏 / 回退和酒馆自己的分支。
// 分支存在同一份手机存档里：phone.chatBranches[threadId] = { name, list: [{ id, name, savedAt, thread, agreements, chronicles }] }，name 是正在聊的这条。
import { describeMessagePlain } from '../memory/message-format.js';
import { createThread, makeId } from '../storage/schema.js';
import { LiveError } from './errors.js';

export const MAX_BRANCHES = 12;
const cut = (text, n) => [...String(text ?? '').replace(/\s+/g, ' ').trim()].slice(0, n).join('');
const ownerOf = item => item.withContactId ?? item.sourceThreadId ?? (item.knowerIds?.length === 1 ? item.knowerIds[0] : null);
const topSeq = thread => Math.max(0, Number(thread?.shardFloor) || 0, ...(thread?.archiveShards ?? []).map(s => Number(s?.seq) || 0));

/** 把线程截到 msgId 为止：之后的小结、记下的事、约定和纪事也当没发生过。 */
export function trimThread(thread, msgId) {
    const at = thread.hotMessages.findIndex(m => m.id === msgId);
    if (at < 0) return null;
    const gone = thread.hotMessages.splice(at + 1);
    const goneIds = new Set(gone.map(m => m.id));
    const kept = new Set([...thread.hotMessages.map(m => m.id), ...(thread.archiveShards ?? []).map(s => s.lastMsgId)]);
    const edge = gone.length ? Math.min(...gone.map(m => Number(m.createdAt) || Infinity)) : Infinity;
    const before = item => (Number(item.createdAt ?? item.at) || 0) < edge;
    thread.softSummaries = (thread.softSummaries ?? []).filter(s => kept.has(s.range?.toMsgId) || (!goneIds.has(s.range?.toMsgId) && before(s)));
    if (!kept.has(thread.softSummaryCursor?.lastMsgId)) {
        const last = thread.softSummaries.at(-1);
        thread.softSummaryCursor = { ...thread.softSummaryCursor, lastMsgId: last?.range?.toMsgId ?? null, newMessagesSince: 0, ...(last ? {} : { lastSummaryDate: null }) };
    }
    if (thread.notebook) thread.notebook = thread.notebook.filter(n => !goneIds.has(n.source) && (n.source !== 'story' || before(n)));
    const relation = thread.relationNow;
    if (relation?.at >= edge) {
        // history 记的是「在 at 这一刻被换掉的旧说法」：退回第一次改动之前的那句
        const past = (relation.history ?? []).findIndex(h => h.at >= edge);
        thread.relationNow = past < 0 ? relation : { ...relation, text: relation.history[past].text, history: relation.history.slice(0, past), at: relation.history[past - 1]?.at ?? 0 };
    }
    return { goneIds, before };
}

export function createChatEdit(ctx) {
    const { store, kernel, bus, clock } = ctx;

    const available = threadId => kernel.isEnabled() && store.getLifeId() != null
        && !!store.getPhoneState()?.threads?.[threadId] && !ctx.lifeMeet?.paused?.(store.getLifeId());
    function requireThread(threadId) {
        kernel.guard();
        if (store.getLifeId() == null) throw new LiveError('rejected', '正文里的手机跟着楼层走，请用隐藏或回退');
        if (ctx.lifeMeet?.paused?.(store.getLifeId())) throw new LiveError('rejected', '线下模式进行中，散场之后再整理聊天');
        const thread = store.getPhoneState()?.threads?.[threadId];
        if (!thread) throw new LiveError('unknown', '找不到这段聊天');
        return store.scoped(store.getLifeId());
    }
    const changed = threadId => {
        bus.emit('archive:created', { threadId, shards: [], count: 0 }); // 让界面丢掉翻出来的旧分片
        bus.emit('message:updated', { threadId, source: 'chat_edit' });
        bus.emit('agreement:changed', { contactId: threadId });
        if (threadId === 'brain') { ctx.brain.arm(); bus.emit('brain:changed', {}); }
    };
    const stop = threadId => ctx.cadence.drop(threadId, new Error('聊天已整理'));
    const branchesOf = (phone, threadId) => (phone.chatBranches ??= {})[threadId] ??= { name: '原来的聊天', list: [] };

    /** 把正在聊的这条收成快照，并从手机里取走它名下的约定和纪事。 */
    function pack(phone, threadId, name) {
        const mine = item => ownerOf(item) === threadId;
        const { pendingTurn, ...thread } = phone.threads[threadId];
        const branch = { id: makeId('branch', clock.now()), name, savedAt: clock.now(), thread: structuredClone({ ...thread, pendingTurn: null }),
            agreements: structuredClone(phone.agreements.filter(mine)), chronicles: structuredClone(phone.chronicles.filter(mine)) };
        const later = threadId === 'brain' ? { later: phone.later, reminders: phone.reminders } : {};
        for (const [key, value] of Object.entries(later)) if (value !== undefined) branch[key] = structuredClone(value);
        return branch;
    }
    function dropOwned(phone, threadId) {
        for (const key of ['agreements', 'chronicles']) phone[key] = phone[key].filter(item => ownerOf(item) !== threadId);
        if (threadId === 'brain') { delete phone.later; delete phone.reminders; }
    }
    function requireRoom(phone, threadId) {
        if ((phone.chatBranches?.[threadId]?.list.length ?? 0) >= MAX_BRANCHES) throw new LiveError('rejected', `分支最多存 ${MAX_BRANCHES} 条，先删掉一条旧的`);
    }
    /** 换上另一条线程。归档分片按序号命名，新线程要从用过的最大序号往后排，免得盖掉别的分支还在用的文件。 */
    function install(phone, threadId, thread) {
        const floor = Math.max(topSeq(phone.threads[threadId]), topSeq(thread), ...(phone.chatBranches?.[threadId]?.list ?? []).map(b => topSeq(b.thread)));
        phone.threads[threadId] = { ...thread, branchId: makeId('line', clock.now()), pendingTurn: null, unreadCount: 0, ...(floor && { shardFloor: floor }) };
    }

    const api = {
        available,
        async clearHistory(id, { confirm } = {}) {
            if (confirm !== true) throw new LiveError('rejected', '删除聊天需要明确确认');
            const scope = requireThread(id);
            await stop(id);
            await scope.mutatePhone(phone => {
                const old = phone.threads[id];
                install(phone, id, { ...old, archivedFaces: [], archivedOwn: [], hotMessages: [], archiveShards: [], draftMessages: [], lastReadMsgId: null,
                    softSummaryCursor: { ...old.softSummaryCursor, lastMsgId: null, newMessagesSince: 0 } });
            });
            changed(id);
        },
        /** 删掉选中的消息，返回能放回去的凭据。TA 已经记下的日记和小本本不动。 */
        async deleteMessages(threadId, messageIds) {
            const scope = requireThread(threadId);
            const ids = new Set(messageIds);
            // 还没送达的一起删时，先把这一轮停下，不然回信会落到已经没有的话上
            if (scope.getPhoneState().threads[threadId].hotMessages.some(m => ids.has(m.id) && m.deliveryState === 'pending')) await stop(threadId);
            const removed = await scope.mutatePhone(phone => {
                const thread = phone.threads[threadId];
                const out = [];
                thread.hotMessages.forEach((message, index) => { if (ids.has(message.id)) out.push({ index, message: structuredClone(message) }); });
                thread.hotMessages = thread.hotMessages.filter(m => !ids.has(m.id));
                if (thread.pendingTurn?.userMsgIds?.some(id => ids.has(id))) thread.pendingTurn = null;
                return { branchId: thread.branchId, items: out };
            });
            changed(threadId);
            return { threadId, lifeId: store.getLifeId(), ...removed, count: removed.items.length };
        },
        async restoreMessages(ticket) {
            const scope = requireThread(ticket.threadId);
            if (ticket.lifeId !== store.getLifeId() || scope.getPhoneState().threads[ticket.threadId].branchId !== ticket.branchId) throw new LiveError('rejected', '已经换到别的聊天，放不回去了');
            await scope.mutatePhone(phone => {
                const list = phone.threads[ticket.threadId].hotMessages;
                const have = new Set(list.map(m => m.id));
                for (const { index, message } of ticket.items) if (!have.has(message.id)) list.splice(Math.min(index, list.length), 0, message);
            });
            changed(ticket.threadId);
        },
        /** 清空重来。keep：先把现在这条存成分支；notebook：连小本本、关系一起忘掉。 */
        async clear(threadId, { confirm = false, keep = true, notebook = false } = {}) {
            if (confirm !== true) throw new LiveError('rejected', '清空聊天需要明确确认');
            const scope = requireThread(threadId);
            await stop(threadId);
            if (keep) requireRoom(scope.getPhoneState(), threadId);
            await scope.mutatePhone(phone => {
                const old = phone.threads[threadId];
                if (keep && (old.hotMessages.length || old.archiveShards?.length)) {
                    const branches = branchesOf(phone, threadId);
                    branches.list.push(pack(phone, threadId, branches.name));
                    branches.name = '重新开始的聊天';
                }
                dropOwned(phone, threadId);
                if (notebook) for (const own of [ctx.mail, ctx.diary]) own?.forget(phone, threadId); // 信箱和日记是两个人的东西，只有连记忆一起清时才当没发生过
                // 主脑的「目前的关系 / TA 知道的我」是资料页里填的，清聊天不动
                const kept = !notebook ? ['notebook', 'relationNow', 'knowsUser'] : threadId === 'brain' ? ['relationNow', 'knowsUser'] : [];
                const { kind, visibility, participantIds, autoNotes, name, bond, bondSince } = old;
                install(phone, threadId, { ...createThread(threadId, kind), visibility, participantIds, ...(bond && { bond, bondSince }), ...(autoNotes !== undefined && { autoNotes }), ...(name !== undefined && { name }),
                    ...Object.fromEntries(kept.filter(k => old[k]).map(k => [k, old[k]])) });
            });
            bus.emit('feats:did', { act: 'clear', contactId: threadId });
            changed(threadId);
        },
        list(threadId) {
            const branches = available(threadId) ? store.getPhoneState().chatBranches?.[threadId] : null;
            return { name: branches?.name ?? '原来的聊天', list: (branches?.list ?? []).map(({ id, name, savedAt, thread }) => {
                const last = thread.hotMessages.findLast(m => m.kind !== 'retracted');
                return { id, name, savedAt, last: last ? cut(describeMessagePlain(last), 40) : '',
                    count: thread.hotMessages.length + (thread.archiveShards ?? []).reduce((n, s) => n + (s.count || 0), 0) };
            }).reverse() };
        },
        /** 从这条消息往后另开一条：原来的整条存进分支，当前聊天停在这句。 */
        async branch(threadId, msgId) {
            const scope = requireThread(threadId);
            requireRoom(scope.getPhoneState(), threadId);
            await stop(threadId);
            const name = await scope.mutatePhone(phone => {
                const thread = structuredClone(phone.threads[threadId]);
                const trimmed = trimThread(thread, msgId);
                if (!trimmed) throw new LiveError('rejected', '更早的归档消息不能分支，请选近一点的');
                requireRoom(phone, threadId);
                const branches = branchesOf(phone, threadId);
                const from = cut(describeMessagePlain(thread.hotMessages.at(-1)), 12);
                branches.list.push(pack(phone, threadId, branches.name));
                branches.name = `从「${from || '这里'}」分出`;
                thread.draftMessages = [];
                install(phone, threadId, thread);
                const stays = item => ownerOf(item) !== threadId || (trimmed.before(item) && !trimmed.goneIds.has(item.sourceMsgId));
                for (const key of ['agreements', 'chronicles']) phone[key] = phone[key].filter(stays);
                if (threadId === 'brain') {
                    delete phone.later;
                    const alive = new Set(phone.agreements.map(a => a.id));
                    phone.reminders = (phone.reminders ?? []).filter(r => alive.has(r.id));
                }
                return branches.name;
            });
            bus.emit('feats:did', { act: 'branch' });
            changed(threadId);
            return { name };
        },
        async switchTo(threadId, branchId) {
            const scope = requireThread(threadId);
            await stop(threadId);
            const name = await scope.mutatePhone(phone => {
                const branches = branchesOf(phone, threadId);
                const at = branches.list.findIndex(b => b.id === branchId);
                if (at < 0) throw new LiveError('rejected', '这条分支已经不在了');
                const [next] = branches.list.splice(at, 1, pack(phone, threadId, branches.name));
                branches.name = next.name;
                dropOwned(phone, threadId);
                const thread = structuredClone(next.thread);
                const { bond, bondSince } = phone.threads[threadId];
                Object.assign(thread, { bond, bondSince });
                install(phone, threadId, thread);
                phone.agreements.push(...structuredClone(next.agreements ?? []));
                phone.chronicles.push(...structuredClone(next.chronicles ?? []));
                for (const key of ['later', 'reminders']) if (next[key]) phone[key] = structuredClone(next[key]);
                return next.name;
            });
            changed(threadId);
            return { name };
        },
        /** branchId 留空 = 给正在聊的这条改名。 */
        async rename(threadId, branchId, rawName) {
            const scope = requireThread(threadId);
            const name = cut(rawName, 24);
            if (!name) throw new LiveError('rejected', '请写个名字');
            await scope.mutatePhone(phone => {
                const branches = branchesOf(phone, threadId);
                const target = branchId ? branches.list.find(b => b.id === branchId) : branches;
                if (target) target.name = name;
            });
        },
        async remove(threadId, branchId, { confirm = false } = {}) {
            if (confirm !== true) throw new LiveError('rejected', '删除分支需要明确确认');
            const scope = requireThread(threadId);
            await scope.mutatePhone(phone => {
                const branches = branchesOf(phone, threadId);
                const gone = branches.list.find(b => b.id === branchId);
                branches.list = branches.list.filter(b => b !== gone);
                // 文件名还会往后排，删掉分支也别让序号倒回去
                if (gone) phone.threads[threadId].shardFloor = Math.max(topSeq(phone.threads[threadId]), topSeq(gone.thread));
            });
        },
    };
    return { api };
}
