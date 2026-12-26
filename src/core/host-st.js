// SillyTavern 宿主适配器：把酒馆 getContext() 的一堆函数收成 Live 用的 host 接口。
// 纯函数式工厂，注入 getContext / win，便于用假上下文在 Node 里测试。
import { storyChatKey } from './story-chat-key.js';
import { isOlder } from './update-st.js';
import { npcFace, changeNpc } from '../media/npc.js';
import { createTavernSave } from './save-st.js';
import { createTavernDrawKey } from './draw-key.js';
import { createMiaoReader } from './draw-miao/host-st.js';
import { createLifeMeetHost } from './host-life-meet.js';
import { createStoryChat } from './host-st/story-chat.js';
import { createStoryTurn } from './host-st/story-turn.js';
import { createUserFiles } from './host-st/user-files.js';
import { createMainGeneration } from './host-st/main-generation.js';
import { createCardLibrary, createCardSource } from './host-st/card-library.js';
import { createPersona } from './host-st/persona.js';
import { createTavernImageCleanup } from './image-cleanup/host-st.js';

export { createCardSource };

const SETTINGS_KEY = 'blueprintLive';

export function createSillyTavernHost({ getContext, win = globalThis }) {
    const ctx = () => getContext();
    const context = { ctx, win };
    const { cleanStory, requestStoryTurn } = createStoryTurn(context);
    let tavern = '';
    const save = createTavernSave({ win, ctx });
    const host = {
        ...createTavernImageCleanup({ win, ctx }),
        ...createCardSource(getContext),
        capabilities: { floor: true, storyInjection: true, preset: true, connectionProfiles: true, dedicatedMeet: true, localNovel: false },
        window: win,
        drawKey: createTavernDrawKey({ win, headers: () => ctx().getRequestHeaders?.() ?? {} }),
        miao: createMiaoReader(ctx),
        npcFace: (name, sex, style, salt) => npcFace(ctx(), win, name, sex, style, salt),
        changeNpc: (...args) => changeNpc(ctx(), win, ...args),
        eventTypes: new Proxy({}, { get: (_, k) => ctx().eventTypes?.[k] }),
        on(eventName, fn) {
            const { eventSource } = ctx();
            eventSource.on(eventName, fn);
            return () => eventSource.removeListener(eventName, fn);
        },
        ...createStoryChat(context, cleanStory),
        /** 经酒馆核心 /api/search/visit 取原始内容（「逛」的榜单 / 订阅用 html:false）。酒馆服务器去请求，浏览器无跨域问题，不需要任何 Key。 */
        async visitUrl(url, { signal, html = false } = {}) {
            const c = ctx();
            const fetchFn = win.fetch ?? globalThis.fetch;
            const headers = { 'Content-Type': 'application/json', ...(c.getRequestHeaders?.() ?? {}) };
            const res = await fetchFn('/api/search/visit', { method: 'POST', headers, body: JSON.stringify({ url, html: !!html }), signal });
            if (!res?.ok) throw new Error(`visit ${res?.status}`);
            return res.text();
        },
        getVariable: name => ctx().variables?.local?.get?.(name),
        setVariable: (name, value) => ctx().variables?.local?.set?.(name, value),
        clearLiveVariable(name) {
            // 只清当前内存中的注入值。local.set 会安排保存聊天元数据。
            const variables = ctx().chatMetadata?.variables;
            if (variables) delete variables[name];
        },

        /** 诊断用：酒馆版本、浏览器。 */
        about: () => ({ tavern, browser: String(win.navigator?.userAgent ?? '').slice(0, 200), window: win.innerWidth ? `${win.innerWidth}×${win.innerHeight}` : '' }),
        /** 太旧的酒馆直接说清楚。问不到版本就照常启动。 */
        async checkTavern(minimum) {
            try { tavern = String((await (await (win.fetch ?? globalThis.fetch)('/version', { signal: AbortSignal.timeout(8000) })).json()).pkgVersion ?? ''); } catch { tavern = ''; }
            if (isOlder(tavern, minimum)) throw Object.assign(new Error(`酒馆现在是 ${tavern}，Live 至少要 ${minimum}，请先更新酒馆`), { code: 'TAVERN_OLD' });
        },
        // 整份存档在用户文件里（storage/save-files.js），开机时 save.open 读进来。
        save,
        readSettings: () => save.current(),
        writeSettings: obj => save.set(obj),
        readChatState: () => ctx().chatMetadata?.[SETTINGS_KEY],
        /** 失败须还原旧对象再抛错（失败保旧）。chatId 不是当前聊天时拒绝写。 */
        async writeChatState(chatId, obj, identity) {
            const c = ctx();
            if (c.getCurrentChatId?.() !== chatId) throw new Error('聊天已切换');
            if (identity != null && identity !== (storyChatKey(host.getHomeChatRef()) ?? c.getCurrentChatId?.())) throw new Error('聊天已切换，本次操作已放弃');
            const meta = c.chatMetadata;
            const previous = meta[SETTINGS_KEY];
            meta[SETTINGS_KEY] = obj;
            try { await c.saveMetadata(); } catch (error) { meta[SETTINGS_KEY] = previous; throw error; }
        },

        /**
         * 「记入剧情」：在当前聊天末尾追加一条旁白楼层（和 /sys 同形：is_system:false、extra.type narrator），
         * 渲染并保存。chatId 不是当前聊天时拒绝。返回新楼层号。保存失败时把这条撤回再抛错（失败保旧）。
         */
        async appendStoryNote(chatId, message) {
            const c = ctx();
            if (c.getCurrentChatId?.() !== chatId) throw new Error('聊天已切换');
            const msg = { ...message, send_date: message.send_date || new Date().toISOString() };
            c.chat.push(msg);
            const floor = c.chat.length - 1;
            try {
                await c.saveChat?.();
            } catch (error) {
                const at = c.chat.indexOf(msg);
                if (at >= 0) c.chat.splice(at, 1);
                throw error;
            }
            try { c.addOneMessage?.(msg); } catch { /* 渲染失败不影响存档，刷新后可见 */ }
            return floor;
        },

        ...createUserFiles(context),
        ...createMainGeneration(context),
        ...createCardLibrary(context),
        getUserPersona: () => ctx().powerUserSettings?.persona_description ?? '',
        async vector(action, payload, signal) {
            if (!['list', 'insert', 'query', 'delete'].includes(action)) throw Error('未知向量操作');
            const headers = { 'Content-Type': 'application/json', ...(ctx().getRequestHeaders?.() ?? {}) };
            const res = await win.fetch(`/api/vector/${action}`, {
                method: 'POST', headers, signal, body: JSON.stringify({ ...payload, source: 'transformers' }),
            });
            if (!res.ok) throw Error(`向量检索不可用 (${res.status})`);
            return action === 'list' || action === 'query' ? res.json() : null;
        },
        ...createPersona(context),
        getConnectionProfiles() {
            const c = ctx();
            const supported = c.ConnectionManagerRequestService?.getSupportedProfiles?.();
            const list = supported ?? c.extensionSettings?.connectionManager?.profiles ?? [];
            return list.map(p => ({ id: p.id, name: p.name ?? p.id, api: p.api ?? '' }));
        },
        requestStoryTurn,
    };
    host.lifeMeet = createLifeMeetHost({ getContext, win, getKey: () => host.getHomeChatRef() });
    return host;
}
