import { isContactHomeChat, isStoryLinkedPhone } from '../state-view.js';
import { reject, uuid } from './floor-context.js';

export function createFloorGroupApi(floor, position) {
    const { ctx, getBaseState, session, state, changed } = floor;
    const { locate, gateOf, status, scope } = position;

    function groupOptions() {
        const loc = locate();
        if (!gateOf(loc)) return [];
        return Object.values(ctx.getComposedState(loc.chatId).contacts)
            .filter(c => isContactHomeChat(c, loc.home) || isStoryLinkedPhone(c, loc.home))
            .map(({ id, name, remark }) => ({ id, name, remark }));
    }

    async function createGroup({ name, memberIds } = {}) {
        const st = status();
        const loc = scope();
        if (!loc || !st.gated || st.readOnly || state.gen || state.pending) throw reject('请在可写的最新正文楼创建群聊');
        const label = String(name ?? '').trim();
        const ids = [...new Set(Array.isArray(memberIds) ? memberIds : [])];
        const allowed = new Set(groupOptions().map(c => c.id));
        if (!label || label.length > 40 || ids.length < 2 || ids.some(id => !allowed.has(id))) {
            throw reject('请填写群名，并选择至少两位本正文的联系人');
        }
        const group = { id: 'floor-group:' + uuid(), name: label, kind: 'group', participantIds: ids, visibility: 'group' };
        const result = await session.commit(loc.snapshot, { type: 'event', entry: { id: uuid(), events: [{ id: uuid(), group }] } });
        if (!result.ok) throw reject('群聊保存失败，请刷新后重试');
        changed();
        ctx.api?.syncStoryImports?.().catch(error => ctx.logger?.warn?.('[蓝图Live] 正文手机消息导入失败', error));
        return group;
    }

    return { groupOptions, createGroup };
}
