// 联系人归属与世界模式的唯一真源。
// 两种联系人：personaSource 'card'（来自酒馆角色卡，绑定 homeChat 正文）/ 'phone'（纯手机人设，不绑任何正文）。
// 纯手机联系人：永远不属于任何正文（不进 Live近况、不受回溯守卫、不能走正文里的线下模式），世界模式挂在联系人自己身上，默认同世，禁止剧情附属。
import { readStoryContext } from '../memory/context-reader.js';
import { isContactHomeChat } from './state-view.js';

import { storyChatKey } from './story-chat-key.js';

export async function readStoryForContact(host, contact, history, adjust = null) {
    const curChatId = host.getChatId?.();
    if (!contact || isContactHomeChat(contact, host.getHomeChatRef?.() ?? null)) {
        const rows = host.getChat?.() ?? [];
        const story = readStoryContext(rows, {
            ...history, clean: host.cleanStory, chatId: curChatId, summaryMetadata: host.getChatMetadata?.(curChatId),
        });
        return { rows, story: adjust ? adjust(story, rows) : story, inHome: true };
    }
    let rows = [];
    if (typeof host.readForeignChat === 'function') {
        try {
            const fetched = await host.readForeignChat(contact.homeChat);
            if (Array.isArray(fetched)) rows = fetched;
        } catch { rows = []; }
    }
    return { rows, story: readStoryContext(rows, { ...history, clean: host.cleanStory, chatId: contact.homeChat?.chatId }), inHome: false };
}

export const PHONE_WORLD_MODES = ['co_world', 'parallel'];

export const isPhoneOnly = contact => contact?.personaSource === 'phone';

/** 联系人当前生效的世界：纯手机读自身；卡来源在所属正文里读当前聊天，跨卡读 chatProfiles 缓存。 */
export function resolveContactWorld(contact, curView, curChatId, phone) {
    if (isPhoneOnly(contact)) {
        const mode = PHONE_WORLD_MODES.includes(contact.worldMode) ? contact.worldMode : 'co_world';
        return { worldMode: mode, routineEnabled: !!contact.routineEnabled, calendarAnchor: contact.calendarAnchor ?? null, inHome: false, phoneOnly: true };
    }
    const home = storyChatKey(contact?.homeChat);
    if (isContactHomeChat(contact, curView.storyHome ?? (typeof curChatId === "object" ? curChatId : null))) {
        return { worldMode: curView.worldMode, routineEnabled: !!curView.routineEnabled, calendarAnchor: curView.calendarAnchor ?? null, inHome: true, phoneOnly: false };
    }
    const prof = phone?.chatProfiles?.[home];
    return { worldMode: prof?.worldMode ?? 'story_attached', routineEnabled: !!prof?.routineEnabled, calendarAnchor: prof?.calendarAnchor ?? null, inHome: false, phoneOnly: false };
}

/** 这段人生里能改时间与作息的人（主脑只过现实时间）。 */
export const lifePeople = phone => Object.values(phone?.contacts ?? {}).filter(c => isPhoneOnly(c) && c.kind !== 'group');

export function setLifePeople(phone, { worldMode, routineEnabled }) {
    for (const c of lifePeople(phone)) {
        if (PHONE_WORLD_MODES.includes(worldMode)) c.worldMode = worldMode;
        if (routineEnabled !== undefined) c.routineEnabled = !!routineEnabled;
    }
}

/** 新加进这段人生的人照着已经选好的来；没选过就跟现实同步、不主动。 */
export const newcomerWorld = chat => ({
    worldMode: chat?.modeChosen && PHONE_WORLD_MODES.includes(chat.worldMode) ? chat.worldMode : 'co_world',
    routineEnabled: !!chat?.routineEnabled,
});

/** 设置页看到的是这段人生里大家的实际情况，不是一份没人听的总设置。 */
export function lifeWorld(chat, contacts) {
    const people = lifePeople({ contacts }), fresh = newcomerWorld(chat);
    if (!people.length) return { ...fresh, total: 0, active: 0 };
    const active = people.filter(c => c.routineEnabled).length;
    const modes = new Set(people.map(c => (PHONE_WORLD_MODES.includes(c.worldMode) ? c.worldMode : 'co_world')));
    return { worldMode: modes.size === 1 ? [...modes][0] : 'mixed', routineEnabled: active === people.length, total: people.length, active };
}
