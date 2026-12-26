// 往当前正文聊天里写东西。酒馆的 saveChat / saveMetadata 会等一会儿才取内存里的正文，
// 可能正好落进切聊天的空档把正文存成空的，还吞错误；这里一律走 host.saveChat()（当场取快照、核对回执）。
import { chatLoaded } from './story-chat.js';
import { storyChatKey } from '../story-chat-key.js';

export function createChatWrite({ ctx }, host, key) {
    const save = () => host.saveChat(undefined, { allowGroup: true });
    function ready(chatId) {
        const c = ctx();
        if (c.getCurrentChatId?.() !== chatId) throw new Error('聊天已切换');
        if (!chatLoaded(c)) throw new Error('正文还没载入完，本次操作已放弃');
        return c;
    }
    const clearing = new Set(); // 空档里没清掉、等载入完补清的变量
    return {
        saveCurrentChat: save,
        /** 失败须还原旧对象再抛错（失败保旧）。chatId 不是当前聊天时拒绝写。 */
        async writeChatState(chatId, obj, identity) {
            const c = ready(chatId);
            if (identity != null && identity !== (storyChatKey(host.getHomeChatRef()) ?? chatId)) throw new Error('聊天已切换，本次操作已放弃');
            const meta = c.chatMetadata;
            const previous = meta[key];
            meta[key] = obj;
            try { await save(); } catch (error) { meta[key] = previous; throw error; }
        },

        /**
         * 「记入剧情」：在当前聊天末尾追加一条旁白楼层（和 /sys 同形：is_system:false、extra.type narrator），
         * 渲染并保存。chatId 不是当前聊天时拒绝。返回新楼层号。保存失败时把这条撤回再抛错（失败保旧）。
         */
        async appendStoryNote(chatId, message) {
            const c = ready(chatId);
            const msg = { ...message, send_date: message.send_date || new Date().toISOString() };
            c.chat.push(msg);
            const floor = c.chat.length - 1;
            try {
                await save();
            } catch (error) {
                const at = c.chat.indexOf(msg);
                if (at >= 0) c.chat.splice(at, 1);
                throw error;
            }
            // 存的途中切走了就别把这条画到别的聊天里。
            if (c.chat.includes(msg)) try { c.addOneMessage?.(msg); } catch { /* 渲染失败不影响存档，刷新后可见 */ }
            return floor;
        },

        /** 正文没载入完时不写（下一次生成会重写）；清空没人会重写，记下来等载入完补上。 */
        setVariable(name, value) {
            const c = ctx();
            if (chatLoaded(c)) return c.variables?.local?.set?.(name, value);
            const type = c.eventTypes?.CHAT_CHANGED;
            if (value !== '' || !type || clearing.has(name)) return;
            clearing.add(name);
            const off = host.on(type, () => {
                if (!chatLoaded(ctx())) return;
                off();
                clearing.delete(name);
                if (ctx().variables?.local?.get?.(name)) ctx().variables.local.set(name, '');
            });
        },
    };
}
