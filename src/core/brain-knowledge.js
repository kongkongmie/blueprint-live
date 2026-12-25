import seed from '../../knowledge/seed.js';
import { keywordScores } from '../memory/notebook-ranking.js';

export const KNOWLEDGE_URL = 'https://raw.githubusercontent.com/kongkongmie/kkm-knowledge-base/main/knowledge.json';
const DAY = 86400000;
const LIMIT = 1024 * 1024;
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
const normalize = text => String(text ?? '').normalize('NFKC').toLowerCase().trim();

export function validKnowledge(doc) {
    return doc?.kind === seed.kind && doc.schema === seed.schema
        && ['version', 'updated'].every(key => typeof doc[key] === 'string' && doc[key])
        && Array.isArray(doc.entries) && doc.entries.length <= 1000
        && new Set(doc.entries.map(entry => entry?.id)).size === doc.entries.length
        && doc.entries.every(entry => entry && ['id', 'title', 'category', 'text'].every(key => typeof entry[key] === 'string')
            && strings(entry.keywords) && (entry.aliases === undefined || strings(entry.aliases))
            && Object.entries(entry).every(([key, value]) => key === 'keywords' || key === 'aliases' || typeof value === 'string'));
}

const newer = (a, b) => a.version.localeCompare(b.version, 'en', { numeric: true }) > 0;

const indexes = new WeakMap();
export function searchKnowledge(doc, signal) {
    const query = normalize(signal).slice(0, 1000);
    if (!query) return [];
    let index = indexes.get(doc);
    if (!index) {
        index = doc.entries.map(entry => ({ entry, keys: [...new Set([entry.title, ...entry.keywords, ...(entry.aliases ?? [])].map(normalize))]
            .filter(key => key.length >= 2 && !/^(蓝图|主脑|小手机|是什么|怎么用|作者|手机|怎么|设置)$/.test(key)) }));
        indexes.set(doc, index);
    }
    const candidates = index.flatMap(({ entry, keys }) => {
        const hits = keys.filter(key => query.includes(key));
        if (!hits.length) return [];
        const exact = hits.includes(query);
        if (!exact && !/[?？]|怎么|如何|哪|谁|什么|吗|能不能|可以|教程|失败|无法|不了|报错|没反应|不见|没了|不出|打不开/.test(query)) return [];
        return [{ entry, weight: Math.max(...hits.map(key => key.length)) + (exact ? 10 : 0) }];
    });
    if (!candidates.length) return [];
    candidates.sort((a, b) => b.weight - a.weight);
    const shortlist = candidates.slice(0, 24);
    const scores = keywordScores(shortlist.map(({ entry }) => ({ id: entry.id, text: entry.text.slice(0, 2400), category: entry.title })), query);
    shortlist.sort((a, b) => b.weight - a.weight || scores.get(b.entry.id) - scores.get(a.entry.id));
    let remaining = 2400;
    const result = [];
    for (const { entry } of shortlist) {
        if (result.length === 3) break;
        const budget = remaining - entry.title.length - 4;
        if (budget <= 0) break;
        const prefix = entry.text.slice(0, budget);
        const text = prefix.length === entry.text.length ? prefix
            : prefix.slice(0, prefix.lastIndexOf('\n\n') > 0 ? prefix.lastIndexOf('\n\n') : Math.max(0, prefix.search(/[。！？.!?][^。！？.!?]*$/) + 1));
        if (!text) continue;
        result.push({ ...entry, text });
        remaining -= entry.title.length + text.length + 4;
    }
    return result;
}

export function createBrainKnowledge({ store, kernel, clock, bus, fetchImpl }, online) {
    let pending, controller, checkedAt = null;
    // 更新扩展后随包那份可能比上次下载的新，取新的。
    const current = () => {
        const saved = store.getSettings().brainKnowledge?.document;
        return saved && newer(saved, seed) ? saved : seed;
    };
    const status = () => {
        const document = current();
        const last = Math.max(checkedAt ?? -1, store.getSettings().brainKnowledge?.checkedAt ?? -1);
        return { version: document.version, updated: document.updated, count: document.entries.length, checkedAt: last < 0 ? null : last };
    };
    async function check(force = true) {
        if (!kernel.isEnabled() || !online()) return status();
        if (pending) return pending;
        if (!force && status().checkedAt != null && clock.now() - status().checkedAt < DAY) return status();
        controller = new AbortController();
        const signal = controller.signal;
        const timer = kernel.timers.setTimeout(() => controller?.abort(), 15000);
        pending = (async () => {
            let document;
            try {
                const response = await (fetchImpl ?? globalThis.fetch)(KNOWLEDGE_URL, {
                    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal,
                });
                if (!response.ok || Number(response.headers?.get('content-length')) > LIMIT) throw Error();
                const reader = response.body.getReader();
                const decoder = new TextDecoder('utf-8', { fatal: true });
                let size = 0, json = '';
                try {
                    for (;;) {
                        const { value, done } = await reader.read();
                        if (done) break;
                        size += value.byteLength;
                        if (size > LIMIT) { await reader.cancel(); throw Error(); }
                        json += decoder.decode(value, { stream: true });
                    }
                    document = JSON.parse(json + decoder.decode());
                } finally { reader.releaseLock(); }
            } catch { /* 继续用现有资料 */ }
            if (!kernel.isEnabled() || !online()) return status();
            checkedAt = clock.now();
            if (!signal.aborted && validKnowledge(document) && newer(document, current())) {
                await store.mutateSettings(settings => { settings.brainKnowledge = { checkedAt, document }; });
            }
            bus.emit('brain:knowledge', status());
            return { ...status(), fetched: !signal.aborted && validKnowledge(document) };
        })();
        try { return await pending; } finally { kernel.timers.clearTimeout(timer); pending = controller = null; }
    }
    return { status, update: check, search: query => searchKnowledge(current(), query), stop: () => controller?.abort() };
}
