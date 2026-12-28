import { clockText } from '../../memory/relative-time.js';
import { requireWritableFloor } from '../api-contacts.js';
import { memberNotes } from '../life-groups.js';
import { isContactHomeChat, isStoryLinkedPhone } from '../state-view.js';
import { reject, uuid } from './floor-context.js';
import { roundsOf } from './floor-state.js';

export function createFloorGroupApi(floor, position) {
    const { ctx, bus, clock, offsetMinutes, session, state, changed, locked } = floor;
    const { locate, gateOf, status, scope, timeAt } = position;

    function groupOptions() {
        const loc = locate();
        if (!gateOf(loc)) return [];
        return Object.values(ctx.getComposedState(loc.chatId).contacts)
            .filter(c => isContactHomeChat(c, loc.home) || isStoryLinkedPhone(c, loc.home))
            .map(({ id, name, remark }) => ({ id, name, remark }));
    }

    function writable(args, message) {
        const st = status();
        const loc = scope(args);
        if (!loc || !st.gated || st.readOnly || state.gen || state.pending) throw reject(st.note || message);
        return loc;
    }
    const syncImports = () => ctx.api?.syncStoryImports?.().catch(error => ctx.logger?.warn?.('[蓝图Live] 正文手机消息导入失败', error));

    async function createGroup({ name, memberIds, withUser = true, reason = "" } = {}) {
        const loc = writable({}, '请在可写的最新正文楼创建群聊');
        const label = String(name ?? '').trim();
        const ids = [...new Set(Array.isArray(memberIds) ? memberIds : [])];
        const allowed = new Set(groupOptions().map(c => c.id));
        if (!label || label.length > 40 || ids.length < 2 || ids.some(id => !allowed.has(id))) {
            throw reject('请填写群名，并选择至少两位本正文的联系人');
        }
        const group = { id: 'floor-group:' + uuid(), name: label, kind: 'group', participantIds: ids, visibility: 'group', withUser: withUser !== false, reason: String(reason).slice(0,200) };
        const result = await session.commit(loc.snapshot, { type: 'event', entry: { id: uuid(), events: [{ id: uuid(), group }] } });
        if (!result.ok) throw reject('群聊保存失败，请刷新后重试');
        changed();
        syncImports();
        return group;
    }

    /** 改群名、加人、移人：再写一份同编号的群，回退或换候选时自然回到上一份。 */
    async function updateGroup(id, { name, memberIds, expectedFloor } = {}) {
        if (expectedFloor) requireWritableFloor(ctx, expectedFloor);
        const loc = writable({ threadId: id }, '请在可写的最新正文楼修改群聊');
        const { group } = loc;
        if (!group) throw reject('找不到这个群');
        const label = name === undefined ? group.name : String(name ?? '').trim();
        if (!label || label.length > 40) throw reject('群名不能空着，也别超过四十个字');

        const { contacts } = ctx.getComposedState(loc.chatId);
        const before = group.participantIds.filter(key => contacts[key]);
        let ids = before;
        if (memberIds) {
            const allowed = new Set([...before, ...groupOptions().map(c => c.id)]);
            ids = [...new Set(memberIds)];
            if (ids.some(key => !allowed.has(key))) throw reject('名单里有人不在本正文，请重新选择');
            if (ids.length < 2) throw reject('群里至少要有两位联系人');
        }
        const notes = memberNotes(contacts, before, ids).map(note => group.withUser === false ? { ...note, text:note.text.replace(/^你邀请/,"邀请").replace(/^你把/,"移除：") } : note);
        const renamed = label !== group.name;
        if (!notes.length && !renamed) return group;

        const next = { ...group, name: label,
            // 界面上藏起来的卡名占位还留在名单里，认回单人卡时要用
            participantIds: [...ids, ...group.participantIds.filter(key => !contacts[key])],
            // 正文里可能还在叫旧群名，导入时要认得
            ...(renamed && { formerNames: [...new Set([...(group.formerNames ?? []), group.name])].filter(old => old !== label) }) };
        const now = clock.now(), storyTime = timeAt(loc.rows, loc.index, roundsOf(loc.row)).text;
        const messages = notes.map((note, i) => ({
            id: uuid(), threadId: id, from: 'me', kind: 'system_note', ...note, targetId: id, // 有 targetId，纪事才当提示写，不当成用户说的话
            threadName: label, visibility: 'group', createdAt: now + i, displayTime: clockText(now, offsetMinutes), ...(storyTime && { storyTime }),
        }));
        // set: 开头的记录会随回退撤掉，又不挡最后一轮重抽；换了人就不该再重抽换人前的那一轮。
        const entry = { id: (messages.length ? 'group:' : 'set:group:') + uuid(), ...(messages.length && { messages }),
            events: [{ id: uuid(), group: next, ...(renamed && { summary: `群「${group.name}」改名为「${label}」` }) }] };
        await locked(async () => {
            const result = await session.commit(loc.snapshot, { type: 'event', entry });
            if (!result.ok) throw reject(result.reason === 'save-failed' ? '群聊没有保存成功，还是原来的样子，请稍后再试' : '楼层或候选已变化，请重新打开群资料');
        });
        changed();
        for (const m of messages) bus.emit('message:added', { threadId: id, msgId: m.id });
        syncImports();
        return next;
    }

    return { groupOptions, createGroup, updateGroup };
}
