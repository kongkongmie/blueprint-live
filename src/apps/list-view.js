// 消息列表视图模型（纯逻辑，无 DOM）：置顶在前，其余按最近消息/草稿时间倒序，标出纯手机/跨卡来源、草稿预览与线下模式状态。
import { nameBook, nameMatches, shownMessage, shownName } from '../core/names.js';
import { splitDrafts } from './chat-controller/message-list.js';
import { describeMessagePlain } from '../memory/message-format.js';

export function buildListView(data, filter = '') {
    const needle = String(filter).trim();
    const book = nameBook(data.getContacts());
    const rows = data.getContacts().map(c => {
        const msgs = data.getMessages(c.id);
        const { sending, waiting: drafts } = splitDrafts(data, c.id);
        const last = shownMessage(sending.at(-1) ?? [...msgs].reverse().find(m => m.kind !== 'retracted') ?? null, book);
        const lastDraft = drafts.at(-1) ?? null;
        const unread = data.getUnread?.(c.id) ?? 0;
        const phoneOnly = c.personaSource === 'phone' && c.kind !== 'group';
        const inCurrentChat = phoneOnly ? false : (data.isContactInCurrentChat?.(c.id) ?? true);
        const homeChatLabel = phoneOnly ? '' : (c.homeChat?.charName || '');
        const draftPreview = lastDraft ? describeMessagePlain(lastDraft) : '';
        const lastText = lastDraft
            ? `[待发送] ${draftPreview}`
            : (last ? (last.visibility === 'group' && last.speaker && last.kind !== 'system_note' ? `${last.speaker}：` : '') + describeMessagePlain(last) : (c.doing || ''));
        return {
            contact: c,
            name: shownName(c),
            last,
            lastText,
            draftCount: drafts.length,
            draftPreview,
            lastAt: Math.max(last?.createdAt ?? 0, lastDraft?.createdAt ?? 0, c.addedAt ?? 0),
            time: lastDraft ? '待发送' : (last?.displayTime ?? ''),
            unread,
            presence: c.presence || 'online',
            meeting: c.presence === 'meeting',
            phoneOnly,
            inCurrentChat,
            homeChatLabel,
        };
    }).filter(r => !needle || r.lastText.includes(needle) || nameMatches(r.contact, needle.toLowerCase()));
    rows.sort((a, b) => Number(b.contact.pinned) - Number(a.contact.pinned) || b.lastAt - a.lastAt);
    return {
        rows,
        pinned: rows.filter(r => r.contact.pinned),
        recent: rows.filter(r => !r.contact.pinned),
        filter: needle,
        enabled: data.isEnabled(),
    };
}
