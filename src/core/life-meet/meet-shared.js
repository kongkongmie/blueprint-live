export const PROMPT = 'blueprint-live-life-meet';
export const JOURNAL = 'blueprint-live-life-meet-v1';
export const VIEW = JOURNAL + ':view';
export const MARK = 'blueprintLiveMeet';
export const lifeMeetError = (code, message) => Object.assign(new Error(message), { code });
export const sameChat = (a, b) => !!a?.avatar && a.avatar === b?.avatar && a.chatId === b.chatId;
export const clone = value => JSON.parse(JSON.stringify(value));
export const trimmed = text => String(text ?? '').trim();
export const clean = text => trimmed(text).replace(/<(think|thinking|Preprint|ECoT|meow_FM|status|status_bar|statusbar|状态栏)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '').trim();
