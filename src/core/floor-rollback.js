// 同层手机的消息清理与回退。
// 隐藏只改显示（剧情、phone 摘要、D4、手机请求照旧）；回退撤掉本楼从某一轮起的记录，可撤销一次。
// 两处写盘的顺序：回退先放草稿再改楼层，撤销先改楼层再清草稿。记录还在楼层里时同号草稿不显示，任一步失败都不丢不重。
import { newId } from './uuid.js';
import { floorMemory, isAgreementLine } from '../memory/floor-record.js';
import { applyAgreements } from './floor-agreements.js';
import { describeMessagePlain } from '../memory/message-format.js';
import { FLOOR_KEY, readFloor, replayFloors, splitRollback } from '../storage/floor-replay.js';
import { ownedByUser } from '../social/feed-alts.js';
import { LiveError } from './errors.js';

const reject = message => new LiveError('rejected', message);
// 放回草稿时去掉的发送期字段。
const SENT_FIELDS = ['threadId', 'from', 'speaker', 'senderName', 'threadName', 'visibility', 'storyTime', 'displayTime', 'displayHidden'];
const AGREEMENT_LABEL = { candidate: '约定候选', active: '约定', ignored: '已忽略的约定候选', cancelled: '取消约定', fulfilled: '兑现约定' };
const CROSS_FLOOR = '这段已被后面的正文引用，请回到那一楼重抽或另开分支';

export function createFloorRollback({
    kernel, bus, session, status, scope, aliasOf, draftTargetAt, writeDrafts, setFloorDrafts, changed, busy, locked,
}) {
    const tickets = new WeakMap();

    /** 只有最新可写楼能清理或回退；不满足时给出可读原因。 */
    function writable(threadId) {
        if (!kernel.isEnabled()) return { reason: '请先打开 Live 总开关' };
        const st = status();
        if (!st.active) return { reason: '当前剧情没有可用的角色正文楼' };
        if (st.historical) return { reason: '正在回看历史楼，手机只读；回到最新楼才能操作' };
        const blocked = busy();
        if (blocked) return { reason: blocked };
        const s = scope(threadId == null ? {} : { threadId });
        if (!s) return { reason: '当前楼层没有这个会话' };
        if (!st.summaryOk) return { reason: '这楼正文没有写摘要，手机暂时只能看' };
        const snapshot = s.snapshot;
        if (snapshot?.floorIndex !== s.index) return { reason: '只有当前剧情最新正文楼可以操作手机' };
        return { s, snapshot };
    }

    function need(threadId) {
        const result = writable(threadId);
        if (result.reason) throw reject(result.reason);
        return result;
    }

    function failure(result) {
        if (result.reason === 'backup-failed') return reject('首次同层备份失败，原记录已保留');
        if (result.reason === 'save-failed') return reject('保存失败，手机记录保持原样，请稍后再试');
        return reject('当前聊天、楼层、候选或记录已变化，请刷新后重试');
    }

    async function setHidden({ threadId, messageIds } = {}, hidden) {
        const { s, snapshot } = need(threadId);
        const wanted = new Set(Array.isArray(messageIds) ? messageIds : []);
        const found = session.read({ through: s.index, limit: 0 }).messages
            .filter(m => wanted.has(m.id) && aliasOf(s, m.threadId) === s.thread.id);
        if (!wanted.size || found.length !== wanted.size) throw reject('所选消息已变化，请刷新后重新选择');
        const ids = found.filter(m => !!m.displayHidden !== hidden).map(m => m.id);
        if (!ids.length) return { ok: true, messageIds: [] };
        await locked(async () => {
            const patches = ids.map(id => ({ id, set: { displayHidden: hidden } }));
            const entry = { id: 'hide:' + newId(), patches };
            const result = await session.commit(snapshot, { type: 'event', entry }, { keepSummary: true });
            if (!result.ok) throw failure(result);
        });
        changed();
        for (const msgId of ids) bus.emit('message:updated', { threadId: s.thread.id, msgId });
        return { ok: true, messageIds: ids };
    }

    /** 算出从这条消息所属轮次起会撤掉什么；不写盘。 */
    function plan(threadId, messageId) {
        const open = writable(threadId);
        if (open.reason) return open;
        const { s, snapshot } = open;
        const replay = session.read({ through: s.index, limit: 0 });
        const target = replay.messages.find(m => m.id === messageId && aliasOf(s, m.threadId) === s.thread.id);
        if (!target) return { reason: '找不到这条消息，请刷新后重新选择' };
        if (target.entryId.startsWith('story:')) return { reason: '这条来自正文里的手机消息，原文还在正文中，不能在手机里回退' };
        if (target.floorIndex !== s.index) return { reason: CROSS_FLOOR };
        const floor = readFloor(s.row);
        const { kept, removed } = splitRollback(floor.entries, target.entryId);
        const gone = new Set(removed.map(item => item.entry.id));
        const lost = m => m.floorIndex === s.index && gone.has(m.entryId);
        const messages = replay.messages.filter(lost);

        const threads = new Map();
        for (const m of messages) {
            const id = aliasOf(s, m.threadId);
            const item = threads.get(id) ?? { id, name: m.threadName || m.storyIdentity || id, count: 0 };
            item.count++;
            threads.set(id, item);
        }

        const rows = s.rows.slice(0, s.index + 1);
        rows[s.index] = { ...s.row, extra: { ...s.row.extra, [FLOOR_KEY]: { ...floor, entries: kept } } };
        const after = replayFloors(rows, { limit: 0 });
        const agreementsOf = path => applyAgreements(path.events, id => aliasOf(s, id)).list;
        const remain = new Map(agreementsOf(after).map(a => [a.id, JSON.stringify(a)]));
        const agreements = agreementsOf(replay).filter(a => remain.get(a.id) !== JSON.stringify(a))
            .map(a => `${AGREEMENT_LABEL[a.state] ?? '约定'}：${a.text}`);
        const moved = replay.events.filter(e => lost(e) && e.feed).map(e => e.feed);
        const posts = moved.filter(op => op.op === 'post');
        const own = posts.filter(op => ownedByUser(op.post.author)).length;
        const reactions = moved.filter(op => op.op === 'comment' || op.op === 'like').length;
        const social = posts.length || reactions
            ? [`动态：撤销 ${posts.length} 条帖子、${reactions} 条评论和点赞${own ? `（含你发的 ${own} 条帖子，不会放回草稿）` : ''}`] : [];
        const events = [...agreements, ...social, ...replay.events.filter(e => lost(e) && e.summary?.trim()).map(e => e.summary.trim())];
        for (const id of new Set(replay.events.filter(e => lost(e) && e.memory).map(e => e.threadId))) {
            const before = floorMemory(replay, [id]);
            const rest = floorMemory(after, [id]);
            for (const note of before.notebook) {
                const old = rest.notebook.find(n => n.id === note.id);
                if (!old || old.text !== note.text || old.deleted !== note.deleted) events.push(`小本本：${note.text}`);
            }
            if (['relationNow', 'knowsUser'].some(key => JSON.stringify(before[key]) !== JSON.stringify(rest[key]))) {
                events.push('关系与知情记录回到之前');
            }
        }
        const states = new Map(replay.messages.map(m => [m.id, m.status]));
        for (const m of after.messages) {
            if (m.status === 'pending' && states.get(m.id) !== 'pending') events.push(m.kind === 'redpacket' ? '红包回到未领取' : '转账回到待收款');
        }
        // 没有结构化约定记录时，才按原话关键词提示。
        for (const m of agreements.length ? [] : messages) {
            const text = m.kind === 'retracted' ? '' : describeMessagePlain(m);
            if (text && isAgreementLine(text)) events.push(`${m.speaker ?? '角色'}：${text}`);
        }

        // 用户自己的输入按会话放回草稿；已撤回的不再放回。
        const retracted = new Set(messages.filter(m => m.kind === 'retracted').map(m => m.id));
        const drafts = new Map();
        for (const { entry } of removed) {
            if (entry.type !== 'round') continue;
            for (const message of entry.input) {
                if (retracted.has(message.id) || message.kind === 'retracted') continue;
                const id = aliasOf(s, message.threadId);
                const list = drafts.get(id) ?? [];
                list.push(Object.fromEntries(Object.entries(message).filter(([key]) => !SENT_FIELDS.includes(key))));
                drafts.set(id, list);
            }
        }
        return {
            s, snapshot, entryId: target.entryId, drafts,
            summary: {
                roundCount: removed.filter(item => item.entry.type === 'round').length,
                messageCount: messages.length, threads: [...threads.values()], events: [...new Set(events)],
            },
        };
    }

    function previewRollback({ threadId, messageId } = {}) {
        const result = plan(threadId, messageId);
        if (result.reason) return { ok: false, reason: result.reason, roundCount: 0, messageCount: 0, threads: [], events: [], ticket: null };
        const ticket = Object.freeze({});
        tickets.set(ticket, { snapshot: result.snapshot, threadId, messageId });
        return { ok: true, reason: null, ...result.summary, ticket };
    }

    async function rollback({ ticket } = {}) {
        const saved = ticket && tickets.get(ticket);
        if (!saved) throw reject('回退确认已失效，请重新选择');
        const blocked = busy();
        if (blocked) throw reject(blocked);
        if (!session.fresh(saved.snapshot)) throw failure({ reason: 'stale' });
        const result = plan(saved.threadId, saved.messageId);
        if (result.reason) throw reject(result.reason);
        const { s, entryId, drafts, summary } = result;
        const targets = [...drafts].map(([id, list]) => ({ target: draftTargetAt(s, s.index, id), list }));
        const record = targets.map(({ target, list }) => ({ key: target.key, ids: list.map(draft => draft.id) }));

        await locked(async () => {
            const added = [];
            async function takeBack() {
                if (!added.length) return;
                try {
                    await writeDrafts(targets[0].target, chat => {
                        for (const { key, ids } of added) {
                            setFloorDrafts(chat, key, (chat.floorDrafts?.[key] ?? []).filter(d => !ids.has(d.id)));
                        }
                    });
                } catch {
                    // 记录仍在楼层里，同号草稿不会显示。
                }
            }
            if (targets.length) {
                try {
                    await writeDrafts(targets[0].target, chat => {
                        for (const { target, list } of targets) {
                            const have = chat.floorDrafts?.[target.key] ?? [];
                            const existing = new Set(have.map(d => d.id));
                            const fresh = list.filter(d => !existing.has(d.id));
                            added.push({ key: target.key, ids: new Set(fresh.map(d => d.id)) });
                            setFloorDrafts(chat, target.key, [...fresh, ...have]);
                        }
                    });
                } catch {
                    await takeBack();
                    throw failure({ reason: 'save-failed' });
                }
            }
            const written = await session.commit(saved.snapshot, { type: 'rollback', entryId, drafts: record });
            if (!written.ok) {
                await takeBack();
                throw failure(written);
            }
        });
        tickets.delete(ticket);
        changed();
        for (const { id } of summary.threads) {
            bus.emit('message:updated', { threadId: id });
            bus.emit('draft:changed', { threadId: id, op: 'restored' });
            bus.emit('notebook:changed', { contactId: id });
        }
        return { ok: true, ...summary };
    }

    async function undoRollback() {
        const { s, snapshot } = need();
        const floor = readFloor(s.row);
        const saved = floor?.rolledBack;
        if (!saved || saved.version !== floor.version) throw reject('没有可撤销的回退，或回退后手机记录已有变化');
        const threadIds = new Set();
        let messageCount = 0;
        for (const { entry } of saved.entries) {
            const selected = entry.replies?.find(reply => reply.id === entry.selectedReplyId);
            for (const m of [...(entry.input ?? []), ...(selected?.messages ?? entry.messages ?? [])]) {
                threadIds.add(aliasOf(s, m.threadId));
                messageCount++;
            }
        }
        await locked(async () => {
            const result = await session.commit(snapshot, { type: 'undoRollback' });
            if (!result.ok) throw failure(result);
            if (!saved.drafts.length) return;
            try {
                await writeDrafts(draftTargetAt(s, s.index, s.thread.id), chat => {
                    for (const { key, ids } of saved.drafts) {
                        setFloorDrafts(chat, key, (chat.floorDrafts?.[key] ?? []).filter(d => !ids.includes(d.id)));
                    }
                });
            } catch {
                // 记录已经回到楼层，同号草稿不会显示，也不会重复发送。
            }
        });
        changed();
        for (const id of threadIds) {
            bus.emit('message:updated', { threadId: id });
            bus.emit('draft:changed', { threadId: id, op: 'removed' });
            bus.emit('notebook:changed', { contactId: id });
        }
        return { ok: true, messageCount };
    }

    return {
        hideMessages: args => setHidden(args, true),
        unhideMessages: args => setHidden(args, false),
        previewRollback, rollback, undoRollback,
    };
}
