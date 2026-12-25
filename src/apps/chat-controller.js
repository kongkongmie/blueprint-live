import { collectMessages } from './chat-controller/message-list.js';
import { buildChatView } from './chat-controller/chat-view.js';
import { createChatActions } from './chat-controller/chat-actions.js';

export { buildContactsView } from './contacts-view.js';
export { buildListView } from './list-view.js';
export { buildSettingsView } from './settings-view.js';
export { groupMessages } from './chat-controller/message-list.js';
export { STATUS_TEXT, describeAgreement } from './chat-controller/chat-view.js';

export function createChatController(data, contactId, { onChange = () => {} } = {}) {
    const scope = data.scope();
    const openedContext = data.context?.get?.();
    const paymentContext = { lifeId: openedContext?.lifeId ?? null, saveId: data.getContact(contactId)?.homeChat?.chatId ?? null };
    const optimistic = new Map(); // msgId -> 刚排队、还没落盘的用户消息
    const loadedShards = new Map(); // seq -> 只读按需加载的归档消息列表
    const ui = { draft: '', typing: false, error: null, sending: false, meetBusy: false, meetError: '', archiveLoading: false, archiveError: '', tokenTipDismissed: false };
    const mine = payload => payload?.threadId === contactId;
    const touch = why => onChange(why);

    scope.on('message:queued', p => { if (mine(p)) { optimistic.set(p.message.id, p.message); touch('queued'); } });
    scope.on('message:added', p => { if (mine(p)) { optimistic.delete(p.msgId); touch('added'); } });
    scope.on('message:updated', p => { if (mine(p)) touch('updated'); });
    scope.on('message:typing', p => { if (mine(p)) { ui.typing = !!p.typing; touch('typing'); } });
    scope.on('draft:changed', p => { if (mine(p)) touch('draft'); });
    scope.on('archive:created', p => {
        if (!mine(p)) return;
        if (loadedShards.size) loadedShards.clear();
        ui.archiveError = '';
        touch('archived');
    });
    scope.on('turn:debouncing', p => { if (mine(p)) touch('debouncing'); });
    scope.on('turn:status', p => {
        if (!mine(p)) return;
        ui.error = p.status === 'failed' ? (p.error ?? { kind: 'unknown', message: '发送失败' }) : null;
        if (p.status === 'failed') optimistic.clear();
        touch('turn');
    });
    for (const name of [
        'agreement:changed', 'chronicle:changed', 'meet:requesting', 'meet:started', 'meet:ended',
        'meet:failed', 'enabled:changed', 'floor:changed', 'contact:changed', 'realtime:tick', 'world:changed', 'weather:changed', 'summary:created', 'prompt:changed', 'stickers:changed', 'profile-deck:changed',
    ]) scope.on(name, () => touch(name));

    const context = { data, contactId, openedContext, paymentContext, optimistic, loadedShards, ui, touch, quoteId: '', messages, view };
    function messages() { return collectMessages(context); }
    function view() { return buildChatView(context); }
    const actions = createChatActions(context);

    return {
        view, act: (op, ...args) => { if (!Object.hasOwn(actions, op)) throw new TypeError(`未知动作：${op}`); return actions[op](...args); },
        get meetBusy() { return ui.meetBusy; },
        dispose() { scope.dispose(); optimistic.clear(); loadedShards.clear(); },
    };
}
