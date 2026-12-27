// 以前同层会把世界卡、多人卡的卡名建成联系人，又没记下「这是占位」。那段正文没再打开过，别处就认不出来。
// 这里照原卡和那段聊天自己的存档补记一次。拿不准（卡、世界书或聊天读不到，聊天另绑了书）就不动，免得藏掉真人。
import { cardNameIsHolder } from '../memory/card-kind.js';
import { readCardImport } from '../memory/card-import.js';
import { sameStoryChat, storyChatKey } from './story-chat-key.js';

export function createCardHolderRecheck({ host, store, kernel, bus }) {
    const tried = new Set();
    let running = null, again = false;
    // 判过的都记下结果，下次开机不再读卡；当前这段正文由 rememberStoryCardHolders 管。
    const due = contact => contact && contact.worldImportHolder === undefined && contact.source === 'main_card'
        && contact.kind !== 'group' && !contact.isBrain && contact.homeChat?.avatar && contact.homeChat.chatId && !contact.homeChat.isGroup
        && !sameStoryChat(contact.homeChat, host.getHomeChatRef?.());
    const mark = contact => JSON.stringify([contact.id, contact.name, storyChatKey(contact.homeChat)]);

    async function judge(contact) {
        const { avatar, chatId, fileName } = contact.homeChat;
        const card = await host.readCard(avatar);
        if (!card) return null;
        if ((card.charName ?? card.name) !== contact.name) return false;
        let missing = false;
        const cardImport = await readCardImport({ async readWorldBook(name) {
            const book = await host.readWorldBook?.(name);
            if (!book?.entries?.length) missing = true;
            return book;
        } }, card);
        if (missing) return null;
        if (!cardNameIsHolder({ cardImport })) return false;
        const { metadata } = await host.readStoryChat(avatar, fileName || chatId);
        const saved = metadata.blueprintLive?.appData;
        if (!saved?.cardImport && metadata.world_info) return null;
        return cardNameIsHolder({ cardKind: saved?.cardKind, cardImport: saved?.cardImport ?? cardImport });
    }

    async function check() {
        if (!host.readCard || !host.readStoryChat) return;
        const found = [];
        for (const contact of Object.values(store.getPhoneState().contacts).filter(due)) {
            if (!kernel.isEnabled()) return;
            const key = mark(contact);
            if (tried.has(key)) continue;
            tried.add(key);
            try {
                const holder = await judge(contact);
                if (holder !== null) found.push({ id: contact.id, key, holder });
            } catch { /* 读不到就照旧显示 */ }
        }
        if (!found.length || !kernel.isEnabled()) return;
        const ids = await store.mutatePhone(phone => {
            if (!kernel.isEnabled()) return [];
            const rows = found.filter(({ id, key }) => due(phone.contacts[id]) && mark(phone.contacts[id]) === key);
            for (const { id, holder } of rows) phone.contacts[id].worldImportHolder = holder;
            return rows.filter(row => row.holder).map(row => row.id);
        });
        for (const contactId of ids ?? []) bus.emit('contact:changed', { contactId, source: 'holder' });
    }
    return () => {
        if (running) { again = true; return running; }
        running = (async () => {
            try { do { again = false; await check(); } while (again); } finally { running = null; }
        })();
        return running;
    };
}
