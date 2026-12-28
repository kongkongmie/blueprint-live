import { storyChatKey } from '../story-chat-key.js';
import { sameStoryChat } from '../state-view.js';
import { newId } from '../uuid.js';

/**
 * 切聊天 / 刷新时酒馆先清空 chat 和 chat_metadata 再去取正文：这段空档里聊天号已经是新的，正文却是空的。
 * 载入完成的聊天一定有 integrity。
 */
export const chatLoaded = c => typeof c.chatMetadata?.integrity === 'string' && c.chatMetadata.integrity !== '';
export const chatLoading = c => (c.getCurrentChatId?.() ?? '') !== '' && !chatLoaded(c);

export function createStoryChat({ ctx, win }, cleanStory) {
    return {
        setStoryPhonePrompt(key, text) { ctx().setExtensionPrompt?.(key, text, 1, 4, false, 0); },
        getChatId: () => (chatLoaded(ctx()) ? ctx().getCurrentChatId?.() ?? null : null),
        chatLoading: () => chatLoading(ctx()),
        /** 酒馆此刻是不是真的在生成。标记和停止键由酒馆同一处一起开关（1.15 到 1.19 都是），任一个还在就算在写。 */
        storyGenerating: () => win.document?.body?.dataset?.generating === 'true' || win.document?.getElementById?.('mes_stop')?.style.display === 'flex',
        apiConnected: () => ctx().onlineStatus !== 'no_connection',
        getChat: () => ctx().chat ?? [],
        cleanStory,
        storyDraftKey() {
            const key = storyChatKey(this.getHomeChatRef());
            return key && 'blueprintLive:storyDraft:' + key;
        },
        restoreStoryDraft() {
            const key = this.storyDraftKey();
            const box = win.document?.querySelector?.('#send_textarea');
            if (!key || !box) return;
            try {
                const saved = JSON.parse(win.localStorage?.getItem(key) ?? 'null');
                if (!saved || (box.value !== '' && box.value !== saved.line)) return;
                box.value = saved.draft;
                win.localStorage.removeItem(key);
                box.dispatchEvent(new win.Event('input', { bubbles: true }));
            } catch { /* 存储暂不可用，下次打开聊天再试。 */ }
        },
        /** 按现有 mes 重画一条消息；通知其他美化脚本跟着重画。正在手动编辑的楼不碰。 */
        async redrawMessage(index) {
            const c = ctx();
            const message = c.chat?.[index];
            if (!message || win.document?.querySelector?.(`#chat .mes[mesid="${index}"] .mes_text textarea`)) return;
            try {
                c.updateMessageBlock?.(index, message);
                if (c.eventTypes?.MESSAGE_UPDATED) await c.eventSource?.emit(c.eventTypes.MESSAGE_UPDATED, index);
            } catch { /* 渲染失败不影响存档，刷新后可见 */ }
        },
        floorBackupKey() {
            const home = this.getHomeChatRef();
            return JSON.stringify([home?.avatar, home?.fileName]);
        },
        backupFloorChat() {
            const file = `Live-K3-backup-${newId()}`;
            return this.saveChat(file).then(() => file);
        },
        /** 当场取正文快照直接存并核对回执。群聊只有传了 allowGroup 才存，备份一律只支持单聊。 */
        async saveChat(backupFile, { allowGroup = false } = {}) {
            let c = ctx();
            if (!chatLoaded(c)) throw new Error('正文还没载入完，这次没有保存');
            const home = this.getHomeChatRef();
            const group = !!home?.isGroup;
            if (!home?.fileName || !Array.isArray(c.chat) || (group ? !allowGroup || backupFile != null : !home.avatar)) {
                throw new Error('当前没有可保存的角色聊天');
            }
            if (!c.chat.length) {
                // 酒馆清空正文和换掉元数据之间还隔着一个微任务；没开场白的卡又确实可以是 0 楼。让一拍再认。
                const id = c.getCurrentChatId?.();
                const meta = c.chatMetadata;
                await new Promise(resolve => setTimeout(resolve, 0));
                c = ctx();
                if (c.getCurrentChatId?.() !== id || c.chatMetadata !== meta || !chatLoaded(c)) throw new Error('聊天已切换');
            }
            const chat = [{ chat_metadata: c.chatMetadata, user_name: 'unused', character_name: 'unused' }, ...c.chat];
            // getContext().saveChat 会吞 HTTP 失败。使用同一存档协议并核对回执。
            const response = await (win.fetch ?? globalThis.fetch)(group ? '/api/chats/group/save' : '/api/chats/save', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', ...c.getRequestHeaders?.() },
                body: JSON.stringify(group ? { id: home.fileName, chat }
                    : { ch_name: home.charName, file_name: backupFile ?? home.fileName, avatar_url: home.avatar, chat }),
            });
            if (!response.ok || (await response.json()).ok !== true) {
                throw Object.assign(new Error('酒馆未确认聊天存档'), { httpStatus: response.status });
            }
            return true;
        },
        getChatMetadata(chatId) {
            const c = ctx();
            return c.getCurrentChatId?.() === chatId ? c.chatMetadata : null;
        },
        canOpenHomeChat() { return typeof ctx().openCharacterChat === 'function'; },
        openHomeChat(home) { return ctx().openCharacterChat(home.fileName); },
        getHomeChatRef() {
            const c = ctx();
            const chatId = c.getCurrentChatId?.() ?? c.chatId;
            if (chatId == null || chatId === '' || !chatLoaded(c)) return null;
            if (c.groupId != null && c.groupId !== '') {
                const group = (c.groups ?? []).find(g => g.id === c.groupId);
                return {
                    chatId: String(chatId),
                    fileName: String(group?.chat_id || chatId).replace(/\.jsonl$/i, ''),
                    avatar: '',
                    charName: String(group?.name ?? '群聊'),
                    isGroup: true,
                    groupId: String(c.groupId),
                };
            }
            const ch = c.characterId != null && c.characterId !== '' ? (c.characters ?? [])[c.characterId] : null;
            return {
                chatId: String(chatId),
                fileName: String(ch?.chat || chatId).replace(/\.jsonl$/i, ''),
                avatar: String(ch?.avatar ?? ''),
                charName: String(ch?.name ?? ''),
                isGroup: false,
                groupId: '',
            };
        },
        async listCardChats(avatar) {
            await this.readCard(avatar);
            const c = ctx();
            const response = await (win.fetch ?? globalThis.fetch)('/api/characters/chats', {
                method: 'POST', headers: c.getRequestHeaders(), body: JSON.stringify({ avatar_url: avatar }),
            });
            if (!response.ok) throw Object.assign(new Error('无法读取角色聊天列表'), { code: 'STORY_CHAT_UNREADABLE' });
            const rows = await response.json();
            if (rows?.error) return [];
            return (Array.isArray(rows) ? rows : []).map(row => ({
                chatId: String(row.file_id ?? row.file_name).replace(/\.jsonl$/i, ''),
                fileName: String(row.file_name), lastAt: row.last_mes, floorCount: Number(row.chat_items) || 0,
                preview: String(row.mes ?? '').slice(0, 140),
            }));
        },
        async readStoryChat(avatar, chatId) {
            const unavailable = () => Object.assign(new Error('剧情聊天不存在或无法读取'), { code: 'STORY_CHAT_UNREADABLE' });
            if (/[/\\\u0000-\u001f]/.test(chatId) || chatId === '.' || chatId === '..') throw unavailable();
            try {
                const c = ctx();
                const response = await (win.fetch ?? globalThis.fetch)('/api/chats/get', {
                    method: 'POST', headers: c.getRequestHeaders(),
                    body: JSON.stringify({ avatar_url: avatar, file_name: chatId }),
                });
                if (!response.ok) throw unavailable();
                const data = await response.json();
                if (!Array.isArray(data) || !data[0]?.chat_metadata) throw unavailable();
                return { metadata: data[0].chat_metadata, rows: data.slice(1).filter(row => typeof row?.mes === 'string') };
            } catch { throw unavailable(); }
        },
        /** 跨卡只读上下文：按 homeChat 从酒馆服务端只读加载对方聊天的楼层；绝不切换当前聊天，失败退回空数组。 */
        async readForeignChat(homeChat) {
            if (!sameStoryChat(homeChat, homeChat)) return [];
            const c = ctx();
            if (sameStoryChat(homeChat, this.getHomeChatRef())) return c.chat ?? [];
            const fetchFn = win.fetch ?? globalThis.fetch;
            if (typeof fetchFn !== 'function') return [];
            try {
                const isGroup = !!homeChat.isGroup;
                const url = isGroup ? '/api/chats/group/get' : '/api/chats/get';
                const payload = isGroup
                    ? { id: homeChat.fileName || homeChat.chatId }
                    : { avatar_url: homeChat.avatar, file_name: homeChat.fileName || homeChat.chatId, ch_name: homeChat.charName };
                const headers = { 'Content-Type': 'application/json', ...(c.getRequestHeaders?.() ?? {}) };
                const res = await fetchFn(url, { method: 'POST', headers, body: JSON.stringify(payload) });
                if (!res?.ok) return [];
                const data = await res.json();
                const rows = Array.isArray(data) ? data : (Array.isArray(data?.chat) ? data.chat : []);
                return rows.filter(m => m && typeof m.mes === 'string');
            } catch {
                return [];
            }
        },
    };
}
