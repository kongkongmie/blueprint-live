import { createAccountOwner } from './account-owner.js';
import { newId } from './uuid.js';
import { chatLoading } from './host-st/story-chat.js';
import { lifeMeetError, sameChat } from './life-meet.js';
import { hashText } from '../memory/context-reader.js';

const WORN = 'blueprint-live-worn';
const NO_POSITION = 9; // 酒馆「人设不发送」

export function createLifeMeetHost({ getContext, win, getKey }) {
    const script = () => import('/script.js');
    const context = getContext;
    const owner = createAccountOwner({ allowSwitch: true, lookup: () => win.fetch('/api/users/me', {
        credentials: 'same-origin', cache: 'no-store', headers: context().getRequestHeaders(),
    }) });
    const scope = async options => JSON.stringify(await owner(options));
    async function request(endpoint, body) {
        const response = await win.fetch('/api/' + endpoint, {
            method: 'POST', headers: context().getRequestHeaders(), body: JSON.stringify(body),
        });
        if (!response.ok) throw lifeMeetError('SAVE_FAILED', '酒馆未确认聊天文件操作');
        return response.json();
    }

    const chatNames = key => ({ avatar_url: key.avatar, file_name: key.fileName ?? key.chatId });

    async function readCharacterChat(key) {
        const names = chatNames(key);
        const rows = await request('chats/get', names);
        if (Array.isArray(rows) && rows.length) return rows;
        const emptyObject = rows && typeof rows === 'object' && Object.keys(rows).length === 0;
        if (!Array.isArray(rows) && !emptyObject) {
            throw lifeMeetError('SAVE_FAILED', '酒馆返回了无效的聊天内容');
        }
        // 酒馆的读取接口也会把读盘失败返回为空。只列文件名，空文件或坏文件仍会列出。
        const files = await request('characters/chats', { avatar_url: key.avatar, simple: true });
        const fileName = (names.file_name + '.jsonl').toLowerCase();
        if (!Array.isArray(files) || files.some(file => typeof file?.file_name !== 'string')
            || files.some(file => file.file_name.toLowerCase() === fileName)) {
            throw lifeMeetError('SAVE_FAILED', '无法确认聊天文件的磁盘状态');
        }
        throw lifeMeetError('CHAT_MISSING', '聊天文件不存在');
    }

    async function returnChatExists(key) {
        if (key.isGroup) {
            const groups = await request('groups/all', {});
            if (!Array.isArray(groups)) throw lifeMeetError('SAVE_FAILED', '无法确认原群聊');
            const group = groups.find(group => String(group.id) === key.groupId);
            const id = key.fileName ?? key.chatId;
            if (!group || !group.chats?.includes(id)) return false;
            const rows = await request('chats/group/get', { id });
            if (!Array.isArray(rows)) throw lifeMeetError('SAVE_FAILED', '无法读取原群聊');
            if (rows.length) return true;
            const files = await request('chats/search', { group_id: group.id });
            if (!Array.isArray(files) || files.some(file => typeof file?.file_name !== 'string')) {
                throw lifeMeetError('SAVE_FAILED', '无法确认原群聊文件');
            }
            if (files.some(file => file.file_name === id)) throw lifeMeetError('SAVE_FAILED', '无法读取原群聊文件');
            return false;
        }
        const response = await post('get', { avatar_url: key.avatar });
        if (response.status === 404) return false;
        if (!response.ok) throw lifeMeetError('SAVE_FAILED', '无法确认原角色卡');
        try { await readCharacterChat(key); }
        catch (error) {
            if (error.code === 'CHAT_MISSING') return false;
            throw error;
        }
        return true;
    }

    async function waitForNativeSave(check) {
        const s = await script();
        const { waitUntilCondition } = await import('/scripts/utils.js');
        check();
        s.cancelDebouncedChatSave();
        try { await waitUntilCondition(() => !s.isChatSaving, 3000, 20); }
        catch { throw lifeMeetError('HOST_BUSY', '酒馆还在保存聊天'); }
        check();
        s.cancelDebouncedChatSave();
    }

    function putOn(script, { name, persona, position }) {
        const power = context().powerUserSettings;
        script.setUserName(name, { toastPersonaNameChange: false });
        Object.assign(power, { persona_description: persona, persona_description_position: position });
    }

    // 建卡和更新：备注第二行记着是谁的卡、上次写进去的内容指纹，靠它认卡，也靠它看出用户有没有手改过。
    const LABEL = 'Live 角色｜蓝图小手机自动建的，线下模式写正文用';
    const stamp = card => hashText(card.name + '\n' + card.description, Infinity);
    const notes = (marker, card) => `${LABEL}\n${marker}#${stamp(card)}`;
    const post = (action, body) => win.fetch('/api/characters/' + action, {
        method: 'POST', headers: context().getRequestHeaders(), body: JSON.stringify(body),
    });
    async function syncCard({ avatar, marker, card }) {
        const note = context().characters.find(item => item.avatar === avatar)?.data?.creator_notes ?? '';
        if (!note.includes(marker + '#') || note.endsWith('#' + stamp(card))) return;
        const response = await post('get', { avatar_url: avatar });
        if (!response.ok) return;
        const { name, description, data } = await response.json();
        if (!data?.creator_notes?.endsWith('#' + stamp({ name, description }))) return; // 在酒馆里改过
        const text = notes(marker, card);
        const merged = await post('merge-attributes', { avatar, ...card, creatorcomment: text, data: { ...card, creator_notes: text } });
        if (!merged.ok) throw lifeMeetError('SAVE_FAILED', '角色卡没更新成');
        await context().getCharacters();
    }
    async function saveCard({ marker, card }) {
        // 上次建到一半断线：卡可能已经在了，接着用那张。
        await context().getCharacters();
        const made = context().characters.find(item => item.data?.creator_notes?.includes(marker + '#'))?.avatar;
        if (made) { await syncCard({ avatar: made, marker, card }); return made; }
        const fileName = 'Live-' + newId(win.crypto);
        const response = await post('create', { file_name: fileName, ch_name: card.name, description: card.description,
            creator: '蓝图 Live', creator_notes: notes(marker, card), tags: 'Live 角色' });
        const avatar = response.ok ? await response.text() : '';
        if (avatar !== fileName + '.png') throw lifeMeetError('SAVE_FAILED', '酒馆未确认存卡');
        await context().getCharacters();
        return avatar;
    }

    return {
        saveCard, syncCard, scope,
        waitForNativeSave,
        delaySave: ms => new Promise(resolve => win.setTimeout(resolve, ms)),
        async readSaved(key, check) {
            await waitForNativeSave(check);
            const saved = await readCharacterChat(key);
            check();
            if (!saved[0]?.chat_metadata) throw lifeMeetError('SAVE_FAILED', '无法确认专属聊天的磁盘状态');
            return saved.slice(1);
        },
        async idle() { return !(await script()).isGenerating(); },
        async open(key, checkOwner) {
            const s = await script();
            if (s.isGenerating()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            const fileName = key.fileName ?? key.chatId;
            const initial = context();
            const index = initial.characters.findIndex(card => card.avatar === key.avatar);
            if (index < 0) throw lifeMeetError('CARD_MISSING', '找不到对应角色卡');
            await s.unshallowCharacter(index);
            await readCharacterChat(key);
            await checkOwner?.();
            if (s.isGenerating() || s.isChatSaving) throw lifeMeetError('HOST_BUSY', '酒馆正在生成或保存聊天');
            if (chatLoading(context())) throw lifeMeetError('CHAT_CHANGED', '酒馆正在载入聊天');
            const c = context();
            const id = c.characters.findIndex(card => card.avatar === key.avatar);
            if (id < 0) throw lifeMeetError('CARD_MISSING', '找不到对应角色卡');
            if (c.groupId || c.characters[c.characterId]?.avatar !== key.avatar) {
                // 选卡会先载入并保存卡上记录的上次聊天，必须让酒馆直接打开已核对的文件。
                const card = c.characters[id];
                if (card.shallow) throw lifeMeetError('SAVE_FAILED', '角色卡尚未加载完整');
                const lastChat = card.chat;
                card.chat = fileName;
                try { await c.selectCharacterById(id); }
                finally {
                    const selected = context();
                    if ((selected.groupId || selected.characters[selected.characterId]?.avatar !== key.avatar)
                        && card.chat === fileName) card.chat = lastChat;
                }
            } else if (!sameChat(getKey(), key)) await c.openCharacterChat(fileName);
            const current = context();
            if (s.isGenerating() || current.groupId || current.characters[current.characterId]?.avatar !== key.avatar) {
                throw lifeMeetError('CHAT_CHANGED', '角色切换未完成');
            }
            if (!sameChat(getKey(), key)) throw lifeMeetError('CHAT_CHANGED', '目标聊天未打开');
        },
        async restore(key, checkOwner) {
            const s = await script();
            const ready = () => {
                if (s.isGenerating()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
                // 正在载入时 getKey() 也是 null，不能当成已经在空白页。
                if (chatLoading(context())) throw lifeMeetError('CHAT_CHANGED', '酒馆正在载入聊天');
            };
            ready();
            const exists = key != null && await returnChatExists(key);
            await checkOwner?.();
            ready();
            if (!exists) {
                if ((key != null || getKey() != null) && !await s.closeCurrentChat()) throw lifeMeetError('CHAT_CHANGED', '未能回到酒馆空白页');
                if (getKey() != null) throw lifeMeetError('CHAT_CHANGED', '酒馆仍有聊天打开');
                return;
            }
            if (!key.isGroup) return this.open(key, checkOwner);
            const { openGroupById, openGroupChat } = await import('/scripts/group-chats.js');
            if (String(context().groupId) !== key.groupId) await openGroupById(key.groupId);
            if (s.isGenerating() || String(context().groupId) !== key.groupId) throw lifeMeetError('CHAT_CHANGED', '未能切回原群聊');
            if (getKey()?.chatId !== key.chatId) await openGroupChat(key.groupId, key.chatId);
            const restored = getKey();
            if (restored?.groupId !== key.groupId || restored.chatId !== key.chatId) throw lifeMeetError('CHAT_CHANGED', '原群聊已变化');
        },
        hasCard: avatar => context().characters.some(card => card.avatar === avatar),
        async create(key, rows, checkOwner) {
            try {
                await readCharacterChat(key);
                throw lifeMeetError('CHAT_EXISTS', '专属聊天文件名已存在');
            } catch (error) {
                if (error.code !== 'CHAT_MISSING') throw error;
            }
            await checkOwner?.();
            const header = { user_name: 'unused', character_name: 'unused', chat_metadata: { integrity: newId(win.crypto) } };
            const result = await request('chats/save', { ...chatNames(key), chat: [header, ...rows], ch_name: 'Live' });
            if (result.ok !== true) throw lifeMeetError('SAVE_FAILED', '专属聊天创建失败');
        },
        async verify(key) {
            await readCharacterChat(key);
        },
        draft(value) {
            const input = win.document.querySelector('#send_textarea');
            if (value === undefined) return input?.value ?? '';
            if (input) {
                input.value = value;
                input.dispatchEvent(new win.Event('input', { bubbles: true }));
            }
        },
        prompt(key, text, filter) { context().setExtensionPrompt(key, text, 1, 4, false, 0, filter); },
        /** 换上另一个用户身份；请求发出的那一刻自动换回，生成失败由调用方换回。中途崩溃靠本机记录还原。 */
        async wear({ name, persona }) {
            const s = await script();
            const { name1, powerUserSettings: power, eventSource, eventTypes } = context();
            const before = { name: name1, persona: power.persona_description ?? '', position: power.persona_description_position };
            if ((!name || name === before.name) && persona === before.persona) return () => {};
            const account = await scope({ fresh: true });
            const key = WORN + ':v2:' + JSON.stringify([account, getKey()]);
            const record = JSON.stringify({ id: newId(), before });
            win.localStorage.setItem(key, record);
            putOn(s, { name: name || before.name, persona, position: before.position === NO_POSITION ? 0 : before.position });
            let worn = true;
            const takeOff = () => {
                if (!worn) return;
                worn = false;
                eventSource.removeListener(eventTypes.CHAT_COMPLETION_SETTINGS_READY, takeOff);
                putOn(s, before);
                void scope({ fresh: true }).then(value => {
                    if (value === account && win.localStorage.getItem(key) === record) win.localStorage.removeItem(key);
                }).catch(() => {});
            };
            eventSource.on(eventTypes.CHAT_COMPLETION_SETTINGS_READY, takeOff);
            return takeOff;
        },
        async takeOffLeftover() {
            const account = await scope({ fresh: true }).catch(() => undefined);
            if (account === undefined) return;
            const key = WORN + ':v2:' + JSON.stringify([account, getKey()]);
            const saved = win.localStorage?.getItem(key);
            if (!saved) return;
            const s = await script();
            if (await scope({ fresh: true }).catch(() => undefined) !== account || win.localStorage.getItem(key) !== saved ||
                key !== WORN + ':v2:' + JSON.stringify([account, getKey()])) return;
            putOn(s, JSON.parse(saved).before);
            win.localStorage.removeItem(key);
        },
        async send(text, name) {
            const s = await script();
            return name ? s.sendMessageAsUser(text.replace(/\{\{user\}\}/gi, () => name), '', null, false, name) : s.sendMessageAsUser(text, '');
        },
        async generate() { return (await script()).Generate('normal'); },
        async stop() { (await script()).stopGeneration(); },
        async swipe(action, index) {
            const s = await script();
            const { SWIPE_SOURCE } = await import('/scripts/constants.js');
            const message = context().chat[index];
            return (action === 'left' ? s.swipe_left : s.swipe_right)(null, { source: SWIPE_SOURCE.SLASH_COMMAND, message });
        },
        async refresh() { await (await script()).redisplayChat({ fade: false }); },
        async display(text) {
            const { getRegexedString, regex_placement } = await import('/scripts/extensions/regex/engine.js');
            return getRegexedString(text, regex_placement.AI_OUTPUT, { isMarkdown: true });
        },
        guardControls(active) {
            const block = event => {
                if (!active() || event.target.closest?.('#bp-live-root, #mes_stop')) return;
                event.preventDefault();
                event.stopImmediatePropagation();
            };
            for (const type of ['click', 'keydown', 'submit']) win.document.addEventListener(type, block, true);
            return () => {
                for (const type of ['click', 'keydown', 'submit']) win.document.removeEventListener(type, block, true);
            };
        },
    };
}
