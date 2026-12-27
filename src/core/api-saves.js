import { savesOf, sameCard } from '../storage/contact-saves.js';
import { createThread } from '../storage/schema.js';
import { LiveError } from './errors.js';
import { storyChatKey, sameStoryChat } from './story-chat-key.js';

const hasHistory = t => !!(t?.notebook?.length || t?.knowsUser || t?.relationNow || t?.hotMessages?.length || t?.archiveShards?.length || t?.softSummaries?.length || t?.megaSummary || t?.megaSummaries?.length || t?.largeSummary || t?.largeSummaries?.length);
const empty = t => !hasHistory(t) && !t?.draftMessages?.length && !t?.pendingTurn;
const reject = text => { throw new LiveError('rejected', text); };

export function requireSameSave(store, contact) {
    const phone = store.getPhoneState();
    const current = phone.contacts[contact.id] ?? phone.groups?.[contact.id];
    if (!current || storyChatKey(current.homeChat) !== storyChatKey(contact.homeChat)) reject('聊天已切换，请回原档重试');
}

export function createSavesApi({ kernel, host, store, bus }) {
    const canOpen = home => kernel.isEnabled() && !!host.openHomeChat && sameCard(host.getHomeChatRef?.(), home) && host.canOpenHomeChat?.(home) !== false;
    async function change(id, chatId, fn) {
        kernel.guard();
        const home = host.getHomeChatRef?.();
        await store.mutatePhone(p => {
            kernel.guard();
            if (!chatId || home?.chatId !== chatId || !sameStoryChat(p.contacts[id]?.homeChat, home) || !sameStoryChat(host.getHomeChatRef?.(), home)) reject('存档已切换，请重新打开');
            fn(p);
        });
        bus.emit('contact:changed', { contactId: id });
    }
    return {
        getContactSaves(id) {
            const p = store.getPhoneState();
            const rows = savesOf(p, id).map(({ homeChat: home, thread: t }, index) => {
                const hot = t?.hotMessages ?? [];
                const shards = t?.archiveShards ?? [];
                return {
                    chatId: home.chatId, name: home.fileName, active: index === 0, canOpen: index !== 0 && canOpen(home),
                    count: hot.length + shards.reduce((n, sh) => n + (sh.count || 0), 0),
                    lastAt: hot.at(-1)?.createdAt ?? shards.at(-1)?.toTs ?? null,
                    preview: structuredClone(hot.slice(-3)), hasHistory: hasHistory(t),
                };
            });
            const t = p.threads[id];
            const current = sameStoryChat(p.contacts[id]?.homeChat, host.getHomeChatRef?.());
            return { rows, offer: !!(kernel.isEnabled() && current && empty(t) && !t?.dismissedImport && rows.slice(1).some(r => r.hasHistory)) };
        },
        dismissSaveImport: (id, chatId) => change(id, chatId, p => {
            (p.threads[id] ??= createThread(id)).dismissedImport = true;
        }),
        inheritSave: (id, chatId, sourceId) => change(id, chatId, p => {
            const source = savesOf(p, id).slice(1).find(s => s.homeChat.chatId === sourceId)?.thread;
            if (!hasHistory(source) || !empty(p.threads[id])) reject('只能向空白存档沿用其他存档的记录');
            // 分片文件只读，复制索引。排队、重试、草稿、未读和查手机通知都留在原档。
            const copy = createThread(id);
            for (const key of ['notebook', 'autoNotes', 'relationNow', 'knowsUser', 'hotMessages', 'archiveShards', 'softSummaries', 'softSummaryCursor', 'megaSummary', 'megaSummaries', 'largeSummary', 'largeSummaries']) {
                if (source[key] != null) copy[key] = structuredClone(source[key]);
            }
            for (const msg of copy.hotMessages) {
                if (msg.deliveryState === 'pending') msg.deliveryState = 'failed';
                delete msg.turnId;
            }
            copy.lastReadMsgId = copy.hotMessages.at(-1)?.id ?? null;
            const { bond, bondSince } = p.threads[id] ?? {};
            if (bond) Object.assign(copy, { bond, bondSince });
            p.threads[id] = copy;
        }),
        async openContactSave(id, chatId) {
            kernel.guard();
            const home = savesOf(store.getPhoneState(), id).slice(1).find(s => s.homeChat.chatId === chatId)?.homeChat;
            if (!home || !canOpen(home)) reject('请在酒馆中切换对话');
            await host.openHomeChat(home);
        },
    };
}
