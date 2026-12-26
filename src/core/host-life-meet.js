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
        const response = await win.fetch('/api/chats/' + endpoint, {
            method: 'POST', headers: context().getRequestHeaders(), body: JSON.stringify(body),
        });
        if (!response.ok) throw lifeMeetError('SAVE_FAILED', '酒馆未确认聊天文件操作');
        return response.json();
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
            const saved = await request('get', { avatar_url: key.avatar, file_name: key.fileName ?? key.chatId });
            check();
            if (!Array.isArray(saved) || !saved[0]?.chat_metadata) throw lifeMeetError('CHAT_MISSING', '无法确认专属聊天的磁盘状态');
            return saved.slice(1);
        },
        async idle() { return !(await script()).isGenerating(); },
        async open(key) {
            const s = await script();
            if (s.isGenerating()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            const c = context();
            const id = c.characters.findIndex(card => card.avatar === key.avatar);
            if (id < 0) throw lifeMeetError('CARD_MISSING', '找不到对应角色卡');
            if (c.groupId || c.characters[c.characterId]?.avatar !== key.avatar) await c.selectCharacterById(id);
            const current = context();
            if (s.isGenerating() || current.groupId || current.characters[current.characterId]?.avatar !== key.avatar) {
                throw lifeMeetError('CHAT_CHANGED', '角色切换未完成');
            }
            if (!sameChat(getKey(), key)) await current.openCharacterChat(key.fileName ?? key.chatId);
            if (!sameChat(getKey(), key)) throw lifeMeetError('CHAT_CHANGED', '目标聊天未打开');
        },
        async restore(key) {
            const s = await script();
            if (s.isGenerating()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            if (key == null) {
                // 正在载入时 getKey() 也是 null，不能当成已经在空白页。
                if (chatLoading(context())) throw lifeMeetError('CHAT_CHANGED', '酒馆正在载入聊天');
                if (getKey() != null && !await s.closeCurrentChat()) throw lifeMeetError('CHAT_CHANGED', '未能回到酒馆空白页');
                if (getKey() != null) throw lifeMeetError('CHAT_CHANGED', '酒馆仍有聊天打开');
                return;
            }
            if (!key.isGroup) return this.open(key);
            const { openGroupById, openGroupChat } = await import('/scripts/group-chats.js');
            if (String(context().groupId) !== key.groupId) await openGroupById(key.groupId);
            if (s.isGenerating() || String(context().groupId) !== key.groupId) throw lifeMeetError('CHAT_CHANGED', '未能切回原群聊');
            if (getKey()?.chatId !== key.chatId) await openGroupChat(key.groupId, key.chatId);
            const restored = getKey();
            if (restored?.groupId !== key.groupId || restored.chatId !== key.chatId) throw lifeMeetError('CHAT_CHANGED', '原群聊已变化');
        },
        hasCard: avatar => context().characters.some(card => card.avatar === avatar),
        async create(key, rows) {
            const names = { avatar_url: key.avatar, file_name: key.chatId };
            const old = await request('get', names);
            if (Array.isArray(old) ? old.length > 0 : Object.keys(old).length > 0) throw lifeMeetError('CHAT_EXISTS', '专属聊天文件名已存在');
            const header = { user_name: 'unused', character_name: 'unused', chat_metadata: { integrity: newId(win.crypto) } };
            const result = await request('save', { ...names, chat: [header, ...rows], ch_name: 'Live' });
            if (result.ok !== true) throw lifeMeetError('SAVE_FAILED', '专属聊天创建失败');
        },
        async verify(key) {
            const rows = await request('get', { avatar_url: key.avatar, file_name: key.fileName ?? key.chatId });
            if (!Array.isArray(rows) || !rows.length) throw lifeMeetError('CHAT_MISSING', '专属聊天文件不存在');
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
