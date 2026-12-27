export const PROMPT = 'blueprint-live-life-meet';
export const JOURNAL = 'blueprint-live-life-meet-v1';
export const VIEW = JOURNAL + ':view';
export const MARK = 'blueprintLiveMeet';
export const lifeMeetError = (code, message) => Object.assign(new Error(message), { code });
export const sameChat = (a, b) => !!a?.avatar && a.avatar === b?.avatar && a.chatId === b.chatId;

export async function chatExists(st, key) {
    try { await st.verify(key); }
    catch (error) {
        if (error.code === 'CHAT_MISSING') return false;
        throw error;
    }
    return true;
}

export function forgetMissingChat(life, lifeId, contactId, key) {
    if (sameChat(life?.dedicatedChats?.[contactId], key)) delete life.dedicatedChats[contactId];
    const alternates = life?.alternateMeetChats?.[contactId];
    const alternate = alternates?.[key.avatar];
    if (alternate?.lifeId === lifeId && sameChat(alternate.ref, key)) delete alternates[key.avatar];
}

export const clone = value => JSON.parse(JSON.stringify(value));
export const trimmed = text => String(text ?? '').trim();
export const automaticOpening = row => row?.is_user && typeof row.extra?.blueprintLiveMeetText === 'string' && !trimmed(row.extra.blueprintLiveMeetText);
export const startsMeet = (rows, start, before) => !rows.slice(start, before).some(row => row.extra?.[MARK]?.role === 'reply');
export const clean = text => trimmed(text).replace(/<(think|thinking|Preprint|ECoT|meow_FM|status|status_bar|statusbar|状态栏)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '').trim();
