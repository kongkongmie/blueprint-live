// SillyTavern 宿主适配器：把酒馆 getContext() 的一堆函数收成 Live 用的 host 接口。
// 纯函数式工厂，注入 getContext / win，便于用假上下文在 Node 里测试。
import { isOlder } from './update-st.js';
import { newId } from './uuid.js';
import { npcFace, changeNpc } from '../media/npc.js';
import { findGuideFloor } from './guide-retract.js';
import { createTavernSave } from './save-st.js';
import { utf8ToBase64 } from '../storage/basics.js';
import { SHARD_FILE_RE, validateShardFileRef } from '../storage/archive.js';
import { readReplyMetadata } from '../transport/adapters/reply-metadata.js';
import { chatImageSrc } from '../media/sanitize.js';
import { digestHex } from './account.js';
import { compressModelImage } from '../media/model-image.js';

import { FONT_FILE } from '../ui/theme.js';
import { createTavernDrawKey } from './draw-key.js';
import { createLifeMeetHost } from './host-life-meet.js';

const SETTINGS_KEY = 'blueprintLive';

const EMBEDDED_BOOK = '__embedded__';
const estTok = text => { let n = 0; for (const ch of String(text)) n += ch.codePointAt(0) >= 0x2e80 ? 1 : 0.3; return Math.ceil(n); };
const asList = v => (Array.isArray(v) ? v : (typeof v === 'string' && v ? [v] : []));

/** 世界书条目归一化：兼容数组 / 对象 map、uid|id、comment|name|keys[0]、keys|key、enabled===false|disable===true。 */
function normalizeBookEntries(rawEntries, bookName) {
    const rows = Array.isArray(rawEntries) ? rawEntries : (rawEntries && typeof rawEntries === 'object' ? Object.values(rawEntries) : []);
    const out = rows.filter(e => e && typeof e === 'object').map((e, idx) => {
        const keys = asList(e.keys ?? e.key).map(String).filter(Boolean);
        const content = String(e.content ?? '');
        const title = String(e.comment || e.name || keys[0] || `条目 ${e.uid ?? e.id ?? idx}`);
        const disabled = e.enabled === false || e.disable === true;
        return {
            uid: String(e.uid ?? e.id ?? idx), book: bookName, title, keys, content, constant: !!e.constant, disabled,
            chars: content.length, estTokens: estTok(content), _order: Number(e.displayIndex ?? e.insertion_order ?? e.order ?? idx),
        };
    });
    out.sort((a, b) => a._order - b._order);
    return out.map(({ _order, ...rest }) => rest);
}

export function createCardSource(getContext) {
    return {
        async listCards() {
            const c = getContext();
            return (c.characters ?? []).filter(x => x?.name && x.avatar)
                .map(x => ({ name: String(x.name), avatar: String(x.avatar), avatarUrl: String(c.getThumbnailUrl?.('avatar', x.avatar) ?? '') }));
        },
        async readCard(avatar) {
            const c = getContext();
            const index = (c.characters ?? []).findIndex(x => x?.avatar === avatar);
            if (index < 0) throw Object.assign(new Error('角色卡不见了'), { code: 'LIFE_SOURCE' });
            if (c.characters[index].shallow) await c.unshallowCharacter?.(index);
            const card = getContext().characters.find(item => item?.avatar === avatar);
            if (!card || card.shallow) throw Object.assign(new Error('角色卡详情未载入'), { code: 'LIFE_SOURCE' });
            return { name: String(card.name), avatar: String(card.avatar), description: String(card.description ?? card.data?.description ?? '') };
        },
    };
}

export function createSillyTavernHost({ getContext, win = globalThis }) {
    const ctx = () => getContext();
    /** 撤回引导用户楼。返回 true=已删、false=该删没删成（留在正文里）、null=没有东西可删（引导句根本没发出去）。 */
    async function retractGuide({ before, line, sentIdx }) {
        const c = ctx();
        const hit = findGuideFloor(c.chat, { before, line, sentIdx });
        if (hit.index < 0) return hit.reason === 'not_found' || hit.reason === 'no_guide' ? null : false;
        const mes = c.chat[hit.index];
        try {
            if (typeof c.deleteMessage === 'function') await c.deleteMessage(hit.index);
            else await c.executeSlashCommandsWithOptions?.(`/cut ${hit.index}`);
        } catch { return false; }
        return !(c.chat ?? []).includes(mes);
    }
    // 酒馆的全局正则（仅发送的那一批也算）：模型在酒馆里读到什么，手机就读到什么。引擎没就绪时原样返回，后面还有一道自己的清洗。
    let regexEngine = null;
    if (win.document) void import('/scripts/extensions/regex/engine.js').then(m => { regexEngine = m; }, () => {});
    const cleaned = new Map();
    let cleanedAt = 0;
    function cleanStory(text, isUser = false) {
        const raw = String(text ?? '');
        if (!regexEngine || !raw) return raw;
        // 重画时会反复读同几楼，记几秒；过期重算，改了正则很快生效。
        if (Date.now() - cleanedAt > 5000) { cleaned.clear(); cleanedAt = Date.now(); }
        const key = (isUser ? 'u' : 'a') + raw;
        if (!cleaned.has(key)) {
            let out = raw;
            const { getRegexedString, regex_placement } = regexEngine;
            // 当作最新一楼来洗：按楼数缩成摘要的正则不该动这里，摘要另外给了。
            try { out = getRegexedString(raw, isUser ? regex_placement.USER_INPUT : regex_placement.AI_OUTPUT, { isPrompt: true, depth: 0 }); } catch { /* 原样 */ }
            cleaned.set(key, String(out ?? raw));
        }
        return cleaned.get(key);
    }
    let tavern = '';
    const save = createTavernSave({ win, ctx, key: SETTINGS_KEY });
    const host = {
        ...createCardSource(getContext),
        capabilities: { floor: true, storyInjection: true, preset: true, connectionProfiles: true, dedicatedMeet: true, localNovel: true },
        window: win,
        drawKey: createTavernDrawKey({ win, headers: () => ctx().getRequestHeaders?.() ?? {} }),
        npcFace: (name, sex, style) => npcFace(ctx(), win, name, sex, style),
        changeNpc: (...args) => changeNpc(ctx(), win, ...args),
        eventTypes: new Proxy({}, { get: (_, k) => ctx().eventTypes?.[k] }),
        on(eventName, fn) {
            const { eventSource } = ctx();
            eventSource.on(eventName, fn);
            return () => eventSource.removeListener(eventName, fn);
        },
        setStoryPhonePrompt(key, text) { ctx().setExtensionPrompt?.(key, text, 1, 4, false, 0); },
        getChatId: () => ctx().getCurrentChatId?.() ?? null,
        getChat: () => ctx().chat ?? [],
        cleanStory,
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
        async saveChat(backupFile) {
            const c = ctx();
            const home = this.getHomeChatRef();
            if (!home?.avatar || !home.fileName || home.isGroup || !Array.isArray(c.chat)) {
                throw new Error('当前没有可保存的角色聊天');
            }
            // getContext().saveChat 会吞 HTTP 失败。使用同一存档协议并核对回执。
            const response = await (win.fetch ?? globalThis.fetch)('/api/chats/save', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', ...c.getRequestHeaders?.() },
                body: JSON.stringify({
                    ch_name: home.charName,
                    file_name: backupFile ?? home.fileName,
                    avatar_url: home.avatar,
                    chat: [{ chat_metadata: c.chatMetadata, user_name: 'unused', character_name: 'unused' }, ...c.chat],
                }),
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
            if (chatId == null || chatId === '') return null;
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
            if (!homeChat?.chatId) return [];
            const c = ctx();
            if (homeChat.chatId === (c.getCurrentChatId?.() ?? null)
                && (homeChat.isGroup ? String(c.groupId) === String(homeChat.groupId)
                    : !!homeChat.avatar && c.characters?.[c.characterId]?.avatar === homeChat.avatar)) return c.chat ?? [];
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
        async writeChatState(chatId, obj) {
            const c = ctx();
            if (c.getCurrentChatId?.() !== chatId) throw new Error('聊天已切换');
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

        async uploadUserFile(name, data) {
            if (!/^bp-live-(?:avatar-[A-Za-z0-9._-]+|(?:img|bg)-[A-Za-z0-9_-]+)\.(?:png|jpg|webp|gif)$/.test(name)) throw new Error('图片文件名无效');
            const fetchFn = win.fetch ?? globalThis.fetch;
            if (typeof fetchFn !== 'function') throw new Error('当前环境无法上传图片');
            const headers = { 'Content-Type': 'application/json', ...(ctx().getRequestHeaders?.() ?? {}) };
            const res = await fetchFn('/api/files/upload', { method: 'POST', headers, body: JSON.stringify({ name, data }) });
            if (!res?.ok) throw new Error('上传图片失败');
            const path = String((await res.json())?.path ?? '');
            const normalized = path.startsWith('/') ? path : `/${path}`;
            if (normalized !== `/user/files/${name}`) throw new Error('上传图片返回路径无效');
            return normalized;
        },
        async saveFontFile(name, file) {
            const data = await new Promise((resolve, reject) => {
                const reader = new win.FileReader();
                reader.onload = () => resolve(String(reader.result).split(',')[1]);
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(file);
            });
            const headers = { 'Content-Type': 'application/json', ...(ctx().getRequestHeaders?.() ?? {}) };
            const res = await win.fetch('/api/files/upload', { method: 'POST', headers, body: JSON.stringify({ name, data }) });
            if (!res.ok) throw new Error(`字体没存进去（${res.status}）`);
            return `/user/files/${name}`;
        },
        async removeFontFile(path) {
            if (!FONT_FILE.test(path)) return;
            const headers = { 'Content-Type': 'application/json', ...(ctx().getRequestHeaders?.() ?? {}) };
            await win.fetch('/api/files/delete', { method: 'POST', headers, body: JSON.stringify({ path }) });
        },
        async readBackupImage(path) {
            const response = await (win.fetch ?? globalThis.fetch)(path, { signal: AbortSignal.timeout(15000), redirect: 'error' });
            if (!response.ok) return '';
            const blob = await response.blob();
            if (blob.size > 8 * 1024 * 1024 || !/^image\/(png|jpeg|webp|gif)$/.test(blob.type)) return '';
            return new Promise((resolve, reject) => {
                const reader = new win.FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(blob);
            });
        },
        async readModelImage(src, maxBytes, signal, { hash = false } = {}) {
            const path = chatImageSrc(src, true);
            if (!path) throw new Error('图片文件名无效');
            const readSignal = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
            const res = await (win.fetch ?? globalThis.fetch)(path, { signal: readSignal, credentials: 'same-origin', redirect: 'error' });
            if (!res.ok) throw new Error('图片文件读取失败');
            const blob = await res.blob();
            if (blob.size > 2 * 1024 * 1024 || !/^image\/(png|jpeg|webp|gif)$/.test(blob.type)) throw new Error('图片文件格式或大小无效');
            signal.throwIfAborted();
            const image = await compressModelImage(blob, maxBytes, signal, win);
            if (!hash) return image;
            return { ...image, hash: await digestHex(new Uint8Array(await blob.arrayBuffer()), win.crypto) };
        },
        /** 会话归档分片写入：POST /api/files/upload（扁平文件名，禁用目录斜杠）。 */
        async writeArchiveShard(fileName, payload) {
            const clean = String(fileName ?? '');
            if (!SHARD_FILE_RE.test(clean)) throw new TypeError(`非法分片文件名：${clean}`);
            const fetchFn = win.fetch ?? globalThis.fetch;
            if (typeof fetchFn !== 'function') throw new Error('当前环境无法写入用户文件');
            const c = ctx();
            const headers = { 'Content-Type': 'application/json', ...(c.getRequestHeaders?.() ?? {}) };
            const data = utf8ToBase64(JSON.stringify(payload));
            const res = await fetchFn('/api/files/upload', { method: 'POST', headers, body: JSON.stringify({ name: clean, data }) });
            if (!res?.ok) throw new Error(`写入归档分片失败：${res?.status ?? 'network'}`);
            let rawPath = '';
            try { rawPath = String((await res.json())?.path ?? ''); } catch { rawPath = ''; }
            const norm = rawPath ? (rawPath.startsWith('/') ? rawPath : `/${rawPath}`) : `/user/files/${clean}`;
            return { fileRef: validateShardFileRef(norm) };
        },
        /** 按需回读历史归档分片（GET /user/files/<name>）。 */
        async readArchiveShard(fileRef) {
            const ref = validateShardFileRef(fileRef);
            const fetchFn = win.fetch ?? globalThis.fetch;
            if (typeof fetchFn !== 'function') throw new Error('当前环境无法读取用户文件');
            const res = await fetchFn(ref, { method: 'GET', credentials: 'same-origin' });
            if (!res?.ok) throw new Error(`读取归档分片失败：${res?.status ?? 'network'}`);
            return res.json();
        },
        /** 删除联系人时清理独占历史分片（404 视为已不存在）。 */
        async deleteArchiveShard(fileRef) {
            const ref = validateShardFileRef(fileRef);
            const fetchFn = win.fetch ?? globalThis.fetch;
            if (typeof fetchFn !== 'function') throw new Error('当前环境无法删除用户文件');
            const c = ctx();
            const headers = { 'Content-Type': 'application/json', ...(c.getRequestHeaders?.() ?? {}) };
            const res = await fetchFn('/api/files/delete', { method: 'POST', headers, body: JSON.stringify({ path: ref }) });
            if (res?.ok || res?.status === 404) return true;
            throw new Error(`删除归档分片失败：${res?.status ?? 'network'}`);
        },

        getBlueprintBridge: () => win.__BP_HOST__ ?? null, // 蓝图主脑扩展桥
        getConnectionService: () => ctx().ConnectionManagerRequestService ?? null,
        getConnectionSource(profile) {
            const map = ctx().CONNECT_API_MAP?.[profile.api];
            return map?.selected === 'openai' ? map.source : '';
        },
        getToolInputState() {
            try {
                const api = win.__blueprintToolInput;
                const state = api?.getState?.();
                if (!state || state.error || api.error) return null;
                const version = String(api.version ?? '');
                const [, major, minor] = /^(\d+)\.(\d+)\.\d+$/.exec(version) ?? [];
                return {
                    version, mode: state.mode, outputEnabled: !!state.outputEnabled,
                    mmdb: !!state.mmdb, nonGemini: !!state.nonGemini,
                    quietSupported: (+major > 3 || (+major === 3 && +minor >= 7)) && typeof api.allowQuietOnce === 'function',
                };
            } catch { return null; }
        },
        async generateMain({ messages, maxTokens, signal, cardClean = false }) {
            const c = ctx();
            const options = { prompt: messages, ...(maxTokens == null ? {} : { responseLength: maxTokens }), ...(signal ? { signal } : {}) };
            signal?.throwIfAborted();
            if (cardClean && this.getToolInputState()?.quietSupported) {
                win.__blueprintToolInput.allowQuietOnce('live-clean');
            }
            // 酒馆的 generateRaw 会丢掉结束原因，清洗需要区分完整结果和截断。
            if (cardClean && typeof c.generateRawData === 'function' && typeof c.extractMessageFromData === 'function') {
                const data = await c.generateRawData(options);
                return { text: c.extractMessageFromData(data), ...readReplyMetadata(data) };
            }
            return c.generateRaw(options);
        },
        /** 当前酒馆激活预设（零缓存，永远现读）。 */
        getActivePreset: () => ctx().chatCompletionSettings ?? null,
        // —— 版式包 / 见面流程用的宿主能力（P1 子任务 B）
        /** 正文里「已认识」的角色（主卡 / 群成员）：只读名字与简介，不存副本。 */
        getStoryCharacters() {
            const c = ctx();
            const out = [];
            const push = ch => { if (ch?.name) out.push({ name: String(ch.name), description: [ch.description, ch.personality].filter(Boolean).join('\n').trim(), avatar: ch.avatar ?? '' }); };
            if (c.groupId != null && c.groupId !== '') {
                const group = (c.groups ?? []).find(g => g.id === c.groupId);
                for (const avatar of group?.members ?? []) push((c.characters ?? []).find(ch => ch.avatar === avatar));
            } else if (c.characterId != null && c.characterId !== '') push((c.characters ?? [])[c.characterId]);
            return out;
        },
        // —— 角色卡设定卡组（P3）：全部严格只读，绝不修改酒馆原卡或世界书
        /** 当前聊天的角色卡原料：字段 / 绑定世界书 / 卡内嵌世界书。无卡返回 null。 */
        getCardRawSources() {
            const c = ctx();
            const chars = c.characters ?? [];
            let ch = null;
            const isGroup = c.groupId != null && c.groupId !== '';
            if (isGroup) {
                const group = (c.groups ?? []).find(g => g.id === c.groupId);
                for (const avatar of group?.members ?? []) { ch = chars.find(x => x.avatar === avatar); if (ch?.name) break; }
            } else if (c.characterId != null && c.characterId !== '') ch = chars[c.characterId];
            if (!ch?.name) return null;
            const spec = [
                ['char_desc', '角色描述', ch.description ?? ch.data?.description],
                ['char_personality', '性格', ch.personality ?? ch.data?.personality],
                ['char_scenario', '场景', ch.scenario ?? ch.data?.scenario],
                ['char_first_mes', '开场白', ch.first_mes ?? ch.data?.first_mes],
                ['char_mes_example', '对话示例', ch.mes_example ?? ch.data?.mes_example],
            ];
            const fields = spec.filter(([, , v]) => String(v ?? '').trim()).map(([id, label, v]) => {
                const content = String(v);
                return { id, label, content, chars: content.length, estTokens: estTok(content), defaultRole: 'world' };
            });
            const bound = [];
            const seen = new Set();
            const add = (name, label, scope) => {
                const n = String(name ?? '').trim();
                if (!n || seen.has(n)) return;
                seen.add(n);
                bound.push({ name: n, label, scope });
            };
            const rawBookEntries = ch.data?.character_book?.entries;
            const embeddedEntries = normalizeBookEntries(rawBookEntries, EMBEDDED_BOOK);
            const embeddedBook = embeddedEntries.length ? { name: EMBEDDED_BOOK, entries: embeddedEntries } : null;
            if (embeddedBook) { seen.add(EMBEDDED_BOOK); bound.push({ name: EMBEDDED_BOOK, label: '卡内嵌世界书', scope: 'embedded' }); }
            add(ch.data?.extensions?.world, '角色主世界书', 'char_primary');
            const charLore = c.worldInfo?.charLore ?? c.world_info?.charLore ?? [];
            const avatarKey = String(ch.avatar ?? '');
            for (const item of Array.isArray(charLore) ? charLore : []) {
                if (item && (item.name === avatarKey || item.name === avatarKey.replace(/.[^.]+$/, ''))) {
                    for (const b of asList(item.extraBooks)) add(b, '角色附加世界书', 'char_extra');
                }
            }
            for (const b of asList(c.chatMetadata?.world_info)) add(b, '当前聊天世界书', 'chat');
            for (const b of asList(c.worldInfo?.globalSelect ?? c.world_info?.globalSelect)) add(b, '启用的全局世界书', 'global');
            return {
                charName: String(ch.name), avatar: String(ch.avatar ?? ''), isGroup,
                chatId: String(c.getCurrentChatId?.() ?? c.chatId ?? ''), fields, boundBooks: bound, embeddedBook,
            };
        },
        /** 世界书目录：当前角色相关（bound）与酒馆全部（all）。 */
        listWorldBooks() {
            const c = ctx();
            const raw = this.getCardRawSources();
            const all = [...new Set(asList(c.getWorldInfoNames?.()).map(String).filter(Boolean))];
            return { bound: (raw?.boundBooks ?? []).map(b => ({ ...b })), all };
        },
        /** 只读取某本世界书的条目（不改任何东西）。不存在 / 出错 = 空书。 */
        async readWorldBook(bookName) {
            const name = String(bookName ?? '');
            if (name === EMBEDDED_BOOK) return { name: EMBEDDED_BOOK, entries: this.getCardRawSources()?.embeddedBook?.entries ?? [] };
            try {
                const data = await ctx().loadWorldInfo?.(name);
                return { name, entries: normalizeBookEntries(data?.entries, name) };
            } catch { return { name, entries: [] }; }
        },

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
        getUserName: () => ctx().name1 ?? '',
        /** 酒馆里存着的全部 <user> 人设（只读），给人生挑身份用。 */
        listPersonas() {
            const c = ctx();
            const { personas = {}, persona_descriptions: details = {} } = c.powerUserSettings ?? {};
            return Object.entries(personas).filter(([, name]) => name && name !== '[Unnamed Persona]').map(([id, name]) => ({
                name, title: details[id]?.title ?? '', persona: details[id]?.description ?? '',
                avatar: typeof c.getThumbnailUrl === 'function' ? c.getThumbnailUrl('persona', id) : `/User Avatars/${encodeURIComponent(id)}`,
            }));
        },
        /** 当前酒馆 <user> 人设默认头像地址（只读）。 */
        getUserAvatar() {
            const c = ctx();
            const selectedId = win.document?.querySelector?.('#user_avatar_block .avatar-container.selected')?.dataset?.avatarId ?? '';
            try {
                const preset = win.BlueprintNPC?.me?.();
                const mine = preset || (!selectedId && Array.from(win.document?.querySelectorAll?.('#chat .mes[is_user="true"] .avatar img') ?? []).at(-1)?.src);
                if (mine) {
                    const u = new URL(mine, win.location.href);
                    if (u.origin === win.location.origin) return u.pathname.replace('/User%20Avatars/', '/User Avatars/') + u.search;
                }
            } catch { /* 旧版宿主 */ }
            const personas = c.powerUserSettings?.personas ?? {};
            const name1 = String(c.name1 ?? '').trim();
            const byName = name1 ? (Object.entries(personas).find(([, n]) => n === name1)?.[0] ?? '') : '';
            const id = String(selectedId || c.chatMetadata?.persona || byName || c.powerUserSettings?.default_persona || '').trim();
            if (!id) return '';
            if (typeof c.getThumbnailUrl === 'function') return String(c.getThumbnailUrl('persona', id) || '');
            return `/User Avatars/${encodeURIComponent(id)}`;
        },
        /** 酒馆角色卡 <char> 默认头像地址（只读）。 */
        getCharAvatar(name = '', homeChatAvatar = '') {
            const c = ctx();
            let file = '';
            if (name) {
                const matches = (c.characters ?? []).filter(x => x?.name === name);
                const ch = matches.find(x => x.avatar === homeChatAvatar) ?? matches[0];
                file = String(ch?.avatar ?? '').trim();
            }
            if (!file) file = String(homeChatAvatar ?? '').trim();
            if (!file && c.characterId != null && c.characterId !== '') {
                const cur = (c.characters ?? [])[c.characterId];
                if (!name || cur?.name === name) file = String(cur?.avatar ?? '').trim();
            }
            if (!file) return '';
            if (typeof c.getThumbnailUrl === 'function') return String(c.getThumbnailUrl('avatar', file) || '');
            return `/characters/${encodeURIComponent(file)}`;
        },
        getConnectionProfiles() {
            const c = ctx();
            const supported = c.ConnectionManagerRequestService?.getSupportedProfiles?.();
            const list = supported ?? c.extensionSettings?.connectionManager?.profiles ?? [];
            return list.map(p => ({ id: p.id, name: p.name ?? p.id, api: p.api ?? '' }));
        },
        /**
         * 见面确认后让正文续写一轮：把引导句写进酒馆输入框并点发送（和用户自己发一句完全同路径，S2 已验）。
         * 实测：/trigger 与空输入直接 Generate 在这里不出请求，所以必须经输入框发送。
         * 成功 = 引导之后 GENERATION_ENDED 时楼层数 >= 发送前 + 2（用户楼 + 正文楼），返回 { floor }。
         * 失败（被中止 / 没写出新楼 / 超时 / 报错）：reject，并自动撤回引导用户楼——只删本次写入的那一条
         * （MESSAGE_SENT 的楼层 id + 内容双重核对，后面已有 AI 楼则不删），错误上带 guideRetracted: true | false。
         */
        async requestStoryTurn({ timeoutMs = 180_000, guide = '' } = {}) {
            const c = ctx();
            const line = String(guide).replace(/\s+/g, ' ').trim();
            const box = win.document?.querySelector('#send_textarea');
            const send = win.document?.querySelector('#send_but');
            const before = (c.chat ?? []).length;
            const need = line && box && send ? 2 : 1;
            const { eventSource } = c;
            const types = c.eventTypes;
            let settle, sentIdx = null;
            const finished = new Promise((resolve, reject) => { settle = { resolve, reject }; });
            const onEnd = () => ((ctx().chat ?? []).length >= before + need ? settle.resolve({ floor: ctx().chat.length - 1 }) : settle.reject(new Error('正文没有写出新的楼层')));
            const onStop = () => settle.reject(new Error('正文生成被中止'));
            const onSent = id => { if (sentIdx == null && Number.isInteger(id) && id >= before) sentIdx = id; };
            eventSource.on(types.GENERATION_ENDED, onEnd);
            eventSource.on(types.GENERATION_STOPPED, onStop);
            if (types.MESSAGE_SENT) eventSource.on(types.MESSAGE_SENT, onSent);
            const timer = setTimeout(() => { try { ctx().stopGeneration?.(); } catch { /* 停不了就算了 */ } settle.reject(new Error('正文生成超时')); }, timeoutMs);
            try {
                if (need === 2) {
                    box.value = line;
                    box.dispatchEvent(new win.Event('input', { bubbles: true }));
                    send.click();
                } else Promise.resolve(c.executeSlashCommandsWithOptions('/trigger await=true')).catch(error => settle.reject(error));
                return await finished;
            } catch (error) {
                if (need === 2) error.guideRetracted = await retractGuide({ before, line, sentIdx });
                throw error;
            } finally {
                clearTimeout(timer);
                eventSource.removeListener(types.GENERATION_ENDED, onEnd);
                eventSource.removeListener(types.GENERATION_STOPPED, onStop);
                if (types.MESSAGE_SENT) eventSource.removeListener(types.MESSAGE_SENT, onSent);
            }
        },
    };
    host.lifeMeet = createLifeMeetHost({ getContext, win, getKey: () => host.getHomeChatRef() });
    return host;
}
