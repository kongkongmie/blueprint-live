// 同层约定只存在楼层里。回信里的候选挂在该条回复的 events 上，用户的确认 / 修改 / 忽略 / 取消
// 写成本层 `agr:` 记录；读取时重放当前路径，换候选、回退、撤销都自然跟随。
//   候选  { agreement: { op: 'candidate', record } }
//   操作  { agreement: { op: 'confirm'|'edit'|'ignore'|'state', agreementId, at, storyTime?, text?, state?, replacesId? } }
import { newId } from './uuid.js';
import { parseReply, stripThinking } from '../memory/line-protocol.js';
import { LiveError } from './errors.js';

const reject = message => new LiveError('rejected', message);
const norm = s => String(s ?? '').replace(/\s+/g, '');
const uuid = () => newId();

/** 返回 { list, changes }；changes 只含确实生效的已确认约定变更。指向已不在路径上的约定的操作直接略过。 */
export function applyAgreements(events, alias = id => id) {
    const map = new Map();
    const changes = [];
    for (const { agreement: op, floorIndex } of events) {
        if (!op) continue;
        if (op.op === 'candidate') {
            const { reschedule, ...record } = structuredClone(op.record);
            record.withContactId = alias(record.withContactId);
            const same = [...map.values()].filter(a => a.withContactId === record.withContactId);
            if (same.some(a => ['candidate', 'active'].includes(a.state) && norm(a.text) === norm(record.text))) continue;
            const target = reschedule ? same.findLast(a => a.state === 'active') : null;
            map.set(record.id, { ...record, state: 'candidate', history: [], floor: true, ...(target && { replacesId: target.id }) });
            continue;
        }
        let record = map.get(op.agreementId);
        if (!record) continue;
        const remember = reason => record.history = [...(record.history ?? []), { text: record.text, changedAt: op.at, reason }];
        let kind = null;
        let was = '';
        if (op.op === 'confirm' && record.state === 'candidate') {
            const old = map.get(op.replacesId ?? record.replacesId);
            if (old?.state === 'active') {
                const { text, whenText, whereText, sourceMsgId } = record;
                map.delete(record.id);
                record = old;
                was = old.text;
                remember('rescheduled');
                Object.assign(record, { text, whenText, whereText, sourceMsgId });
                kind = 'rescheduled';
            } else {
                record.state = 'active';
                delete record.replacesId;
                kind = 'new';
            }
        } else if (op.op === 'ignore' && record.state === 'candidate') {
            record.state = 'ignored';
        } else if (op.op === 'edit' && ['candidate', 'active'].includes(record.state)) {
            if (record.state === 'active') {
                was = record.text;
                remember('rescheduled');
                kind = 'rescheduled';
            }
            // 改过的那句为准，原先拆出来的时间地点不再沿用。
            Object.assign(record, { text: op.text, whenText: '', whereText: '' });
        } else if (op.op === 'state' && record.state === 'active' && ['fulfilled', 'cancelled'].includes(op.state)) {
            remember(op.state);
            record.state = op.state;
            kind = op.state;
        } else continue;
        Object.assign(record, { updatedAt: op.at, floor: true });
        if (kind) changes.push({ floorIndex, kind, was, record: structuredClone(record) });
    }
    return { list: [...map.values()], changes };
}

/** 本楼 phone 摘要里的约定句子：只写已确认的约定及其变更。 */
export function agreementNotes(replay, index) {
    const clip = text => (text.length > 100 ? `${text.slice(0, 99)}…` : text);
    return applyAgreements(replay.events ?? []).changes.filter(c => c.floorIndex === index).map(({ kind, was, record }) => {
        const extra = [record.whenText, record.whereText].filter(p => p && !record.text.includes(p)).join('，');
        const text = clip(extra ? `${record.text}（${extra}）` : record.text);
        const body = {
            new: `新约定：${text}`, rescheduled: `约定改期：「${clip(was)}」改为「${text}」`,
            cancelled: `约定已取消：${text}`, fulfilled: `约定已兑现：${text}`,
        }[kind];
        return [record.visibility === 'group' ? '群聊' : '私聊', record.threadName, body].filter(Boolean).join('｜');
    });
}

/** 发给角色的约定：单聊含本人的与其所在群的，群聊只含本群的。 */
export function promptAgreements(list, threadId, groups) {
    return list.flatMap(a => {
        if (a.withContactId === threadId || a.visibility === 'public') return [{ ...a, withContactId: threadId }];
        const group = a.visibility === 'group' ? groups[a.withContactId] : null;
        return group?.participantIds.includes(threadId)
            ? [{ ...a, visibility: 'private', withContactId: threadId, text: `群「${group.name}」：${a.text}` }] : [];
    }).map(a => (a.visibility === 'group' ? { ...a, visibility: 'private' } : a));
}

export function candidateEvents(candidates, { thread, group, sourceMsgId, storyTime, now }) {
    return candidates.filter(c => c.text?.trim()).map(c => ({
        id: uuid(), threadId: thread.id,
        agreement: { op: 'candidate', record: {
            id: 'agr-' + uuid(), withContactId: thread.id, threadName: thread.name, visibility: group ? 'group' : 'private',
            text: c.text.trim(), whenText: c.whenText || '', whereText: c.whereText || '',
            sourceMsgId, createdAt: now, updatedAt: now,
            ...(c.reschedule && { reschedule: true }), ...(storyTime && { storyTime }),
        } },
    }));
}

export function createFloorAgreements({ kernel, bus, clock, session, status, scope, aliasOf, storyTime, changed, busy, locked }) {
    function read() {
        const st = status();
        const s = st.active && st.gated ? scope() : null;
        if (!s) return null;
        const events = session.read({ through: s.index, limit: 0 }).events;
        const { list } = applyAgreements(events, id => aliasOf(s, id));
        return { st, s, list };
    }

    /** 这条约定归当前楼层管（人生里的约定走账本）。 */
    function owns(id) {
        const now = read();
        const record = now?.list.find(a => a.id === id);
        return !!record && now.st.threadIds.includes(record.withContactId);
    }

    async function act(id, op, extra = {}) {
        kernel.guard();
        const blocked = busy();
        if (blocked) throw reject(blocked);
        const now = read();
        if (!now) throw reject('当前楼层没有可操作的约定');
        const { st, s, list } = now;
        if (st.historical) throw reject('正在回看历史楼，约定只读；回到最新楼才能操作');
        if (st.readOnly || s.snapshot?.floorIndex !== s.index) throw reject('这楼正文没有写摘要，手机暂时只能看');
        const record = list.find(a => a.id === id);
        const allowed = { confirm: ['candidate'], ignore: ['candidate'], state: ['active'], edit: ['candidate', 'active'] }[op];
        if (!record || !allowed.includes(record.state)) throw reject('这条约定已变化，请刷新后重试');
        const target = op === 'confirm' && list.find(a => a.id === record.replacesId);
        const agreement = {
            op, agreementId: id, at: clock.now(), ...extra, ...(storyTime()?.text && { storyTime: storyTime().text }),
            ...(target && { replacesId: target.id }),
        };
        await locked(async () => {
            const result = await session.commit(s.snapshot, { type: 'event', entry: {
                id: 'agr:' + uuid(), events: [{ id: uuid(), threadId: record.withContactId, agreement }],
            } });
            if (result.ok) return;
            if (result.reason === 'backup-failed') throw reject('首次同层备份失败，原记录已保留');
            if (result.reason === 'save-failed') throw reject('约定保存失败，原记录已保留，请稍后再试');
            throw reject('当前聊天、楼层、候选或记录已变化，请刷新后重试');
        });
        changed();
        const after = read().list;
        const saved = after.find(a => a.id === id) ?? after.find(a => a.id === target?.id);
        bus.emit('agreement:changed', { contactId: record.withContactId, agreementId: saved.id, state: saved.state });
        return structuredClone(saved);
    }

    return {
        owns,
        confirm: id => act(id, 'confirm'),
        ignore: id => act(id, 'ignore'),
        setState(id, state) {
            if (state === 'ignored') return act(id, 'ignore');
            if (!['fulfilled', 'cancelled'].includes(state)) return Promise.reject(reject('不支持的约定状态'));
            return act(id, 'state', { state });
        },
        edit(id, text) {
            const value = String(text ?? '').replace(/\s+/g, ' ').trim();
            if (!value || value.length > 200) return Promise.reject(reject('约定请写一句话，不超过 200 字'));
            return act(id, 'edit', { text: value });
        },
    };
}
