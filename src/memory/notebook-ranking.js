// 只允许浏览器本机的兼容服务，不跟随重定向，不附带酒馆凭据。
export function notebookOptions(raw = {}) {
    let url = '';
    try {
        const u = new URL(raw.url);
        if (['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && ['http:', 'https:'].includes(u.protocol)
            && !u.username && !u.password && !u.search && !u.hash) {
            url = u.href.replace(/\/+$/, '');
            if (u.pathname === '/') url += '/v1';
            if (!url.endsWith('/embeddings')) url += '/embeddings';
        }
    } catch { /* 未填或无效 */ }
    const factor = (value, fallback) => Number.isFinite(value) ? Math.min(5, Math.max(0, value)) : fallback;
    return {
        mode: ['auto', 'endpoint', 'local'].includes(raw?.mode) ? raw.mode : 'all', url,
        model: String(raw?.model ?? '').trim().slice(0, 160),
        relevance: factor(raw?.relevance, 1), importance: factor(raw?.importance, 0.4), recency: factor(raw?.recency, 0.3),
    };
}

// 中文字二元组保留短语，单字低权重补足短查询。拉丁字母按词匹配。
function terms(value) {
    const words = String(value).normalize('NFKC').toLowerCase().match(/[a-z0-9]+|[\p{Script=Han}]+/gu) ?? [];
    const result = [];
    for (const word of words) {
        if (/^[a-z0-9]/.test(word)) {
            if (!/^(a|i|the|of|to|is|it|you|and|my|in|an)$/.test(word)) result.push(word);
            continue;
        }
        const chars = [...word];
        for (let i = 0; i < chars.length; i++) {
            if (i) result.push(chars[i - 1] + chars[i]);
            if (!'的了和是我你他她它有在也不都啊吧呢吗去想要会一个就'.includes(chars[i])) result.push(chars[i]);
        }
    }
    return result;
}

export function keywordScores(notes, query) {
    const wanted = new Set(terms(query)), df = new Map();
    let total = 0;
    const docs = notes.map(note => {
        const words = terms(note.text), counts = new Map();
        total += words.length;
        for (const word of words) if (wanted.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1);
        for (const word of counts.keys()) df.set(word, (df.get(word) ?? 0) + 1);
        return { note, counts, length: words.length };
    });
    const mean = total / docs.length || 1;
    return new Map(docs.map(({ note, counts, length }) => {
        let score = query.includes(note.category) ? 2 : 0;
        for (const [word, tf] of counts) {
            const freq = df.get(word);
            const idf = Math.log1p((docs.length - freq + 0.5) / (freq + 0.5));
            const bm25 = idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * length / mean));
            score += word.length === 1 ? bm25 * 0.2 : bm25;
        }
        return [note.id, score / (1 + score)];
    }));
}

export const RECALL_LIMIT = 6;
const WHOLE_CHARS = 8000; // 整本带的上限，约两三百条
export const wholeBook = options => options?.mode === 'all';
/** 发给模型的样子：一类一行，省掉重复的分类名。 */
export function noteLines(notes) {
    const groups = new Map();
    for (const n of notes) groups.set(n.category, [...(groups.get(n.category) ?? []), n.text.replace(/[。；;\s]+$/, '')]);
    return [...groups].map(([name, texts]) => `- ${name}｜${texts.join('；')}`).join('\n');
}
/** 整本都带。真写满了才舍掉不重要的旧事；输出按记下的先后。 */
function wholeNotes(active) {
    let left = WHOLE_CHARS;
    const order = [...active].sort((a, b) => !!b.pinned - !!a.pinned || (b.weight ?? 1) - (a.weight ?? 1) || b.at - a.at);
    const kept = new Set(order.filter(n => (left -= n.text.length + 1) >= 0));
    return active.filter(n => kept.has(n));
}
// 置顶预留名额。其余按类内名次轮流取，避免单个分类挤满整轮。
export function rankNotes(notes, query, k = RECALL_LIMIT, { scores, options, now = Date.now(), trace } = {}) {
    const active = (notes ?? []).filter(n => !n.deleted);
    if (wholeBook(options)) {
        if (trace) Object.assign(trace, { layer: 'all', hits: [] });
        return wholeNotes(active);
    }
    const factors = notebookOptions(options);
    const values = scores ?? keywordScores(active, query);
    const groups = new Map(), pinned = [];
    for (const item of active) {
        const relevance = values.get(item.id) ?? 0;
        if (!relevance && !item.pinned) continue;
        const importance = (item.weight ?? 1) / 5;
        const recency = 2 ** (-Math.max(0, now - (item.at || 0)) / (30 * 86400000));
        const score = relevance * factors.relevance + importance * factors.importance + recency * factors.recency;
        const row = { item, score, relevance, importance, recency };
        if (item.pinned) { pinned.push(row); continue; }
        const group = groups.get(item.category) ?? [];
        group.push(row);
        groups.set(item.category, group);
    }
    const order = (a, b) => b.score - a.score || b.item.at - a.item.at;
    const rows = [...groups.values()].flatMap(group => group.sort(order).map((hit, i) => ({ ...hit, i })));
    const hits = [...pinned.sort(order), ...rows.sort((a, b) => a.i - b.i || order(a, b))].slice(0, Math.max(0, k));
    if (trace) trace.hits = hits.map(({ item, score, relevance, importance, recency }) => ({ id: item.id, score, relevance, importance, recency }));
    return hits.map(r => r.item);
}
