// 存档层最底下的几个小函数，不引用任何文件；memory / realtime 里只要编号或夹范围的都从这里拿，免得和 schema 绕成一圈。
// summaryFloors 楼摘要 + 最近 historyFloors 次回复的全文（连同后面你说的话）。
export const STORY_HISTORY_DEFAULTS = { enabled: true, summaryFloors: 8, historyFloors: 1, maxHistoryChars: 6000 };

export function normalizePhoneHistoryLimit(value) {
    const n = Math.trunc(Number(value));
    return Number.isFinite(n) ? Math.min(300, Math.max(50, n)) : 50;
}

export function normalizeStoryHistory(raw) {
    const clamp = (value, min, max, fallback) => {
        const n = value === '' || value == null ? NaN : Number(value);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
    };
    return {
        enabled: raw?.enabled !== false,
        summaryFloors: clamp(raw?.summaryFloors, 1, 30, STORY_HISTORY_DEFAULTS.summaryFloors),
        historyFloors: clamp(raw?.historyFloors, 1, 30, STORY_HISTORY_DEFAULTS.historyFloors),
        maxHistoryChars: clamp(raw?.maxHistoryChars, 500, 20000, STORY_HISTORY_DEFAULTS.maxHistoryChars),
    };
}

/** 0.3.26 前默认带 8 楼原文、共 2800 字。没动过的换成新默认，自己改过的留着。 */
export function migrateStoryHistory(raw, migrated) {
    const old = { ...raw };
    if (!migrated && Number(old.historyFloors) === 8) delete old.historyFloors;
    if (!migrated && Number(old.maxHistoryChars) === 2800) delete old.maxHistoryChars;
    return normalizeStoryHistory(old);
}

let counter = 0;
/** 稳定唯一 id：前缀 + 时间 + 递增 + 随机尾。 */
export function makeId(prefix, now = Date.now()) {
    counter = (counter + 1) % 1e6;
    return `${prefix}-${now.toString(36)}-${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 文本 → base64（酒馆的上传接口只收 base64）。 */
export function utf8ToBase64(text) {
    const bytes = new TextEncoder().encode(String(text));
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 0x8000) {
        chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
    }
    return btoa(chunks.join(''));
}
