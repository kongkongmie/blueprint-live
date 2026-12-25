import { RECALL_LIMIT, notebookOptions, rankNotes } from './notebook-ranking.js';

// ST 1.18 的 /list 只返回数字 hash，/insert 不返回 JSON。使用完整键（chatId 常有很长的公共前缀）。
function fingerprint(value) {
    let hash = 0;
    for (const ch of value) hash = (hash * 131 + ch.codePointAt(0)) % 0x100000000000;
    return hash;
}
export const collectionFor = (id, save) => 'live-notes-' + fingerprint(JSON.stringify([id, save ?? null])).toString(36);

const noteText = n => `${n.category}｜${n.text}`;
const noteHash = n => fingerprint(JSON.stringify([n.id, noteText(n)]));

async function guarded({ kernel, signal, rebuild }, work) {
    if (!kernel.isEnabled() || signal?.aborted) return null;
    const controller = new AbortController();
    const abort = () => controller.abort();
    const release = kernel.requests.track(controller);
    const timer = kernel.timers.setTimeout(abort, rebuild ? 90000 : 6000);
    signal?.addEventListener('abort', abort);
    try {
        return await work(controller.signal);
    } catch { return null; }
    finally {
        kernel.timers.clearTimeout(timer);
        release();
        signal?.removeEventListener('abort', abort);
    }
}

// 即使删掉的是最后一条，也主动移除该条及旧版索引。离线时下次检索再校正。
export function removeNoteVectors(context, note) {
    return withCollection(context, async (call, saved) => {
        const keys = new Set([note, ...(note.history ?? [])].map(noteHash));
        const hashes = saved.filter(h => keys.has(h));
        if (hashes.length) await call('delete', { hashes });
    });
}


function withCollection(context, run) {
    const { host, kernel, contactId, saveId } = context;
    if (!host?.vector) return null;
    return guarded(context, async signal => {
        const collectionId = collectionFor(contactId, saveId);
        const call = (action, data = {}) => {
            kernel.guard();
            signal.throwIfAborted();
            return host.vector(action, { collectionId, source: 'transformers', ...data }, signal);
        };
        const saved = await call('list');
        if (!Array.isArray(saved) || !saved.every(Number.isFinite)) return null;
        return await run(call, saved);
    });
}

function tavernScores(context) {
    const { notes, query, k, rebuild } = context;
    return withCollection(context, async (call, saved) => {
        const rows = notes.map((n, index) => ({ hash: noteHash(n), text: noteText(n), index }));
        const byHash = new Map(notes.map(n => [noteHash(n), n.id]));
        const stale = saved.filter(h => rebuild || !byHash.has(h));
        if (stale.length) await call('delete', { hashes: stale });
        const exists = new Set(rebuild ? [] : saved);
        const items = rows.filter(row => !exists.has(row.hash));
        if (items.length) await call('insert', { items });
        const scores = new Map();
        if (rebuild) return scores;
        const result = await call('query', { searchText: query, topK: 3 * k, threshold: 0.35 });
        // ST 没返回原始分，metadata 已按相似度排序和过滤，hashes 未过滤。
        for (const { hash } of result.metadata) {
            const id = byHash.get(hash);
            if (id && !scores.has(id)) scores.set(id, 1 / (1 + scores.size / 3));
        }
        return scores.size ? scores : null;
    });
}

const valid = v => Array.isArray(v) && v.length && v.length <= 16384 && v.every(Number.isFinite) && v.some(x => x !== 0);
function cosine(a, b) {
    if (!valid(a) || !valid(b) || a.length !== b.length) throw Error('向量维度不一致');
    let x = 0, y = 0, dot = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        x += a[i] ** 2;
        y += b[i] ** 2;
    }
    return dot / Math.sqrt(x * y);
}

function endpointScores(context) {
    const { options: { url, model }, query, notes, rebuild, kernel, fetchImpl, host } = context;
    if (!url || !model) return null;
    return guarded(context, async signal => {
        const vectors = new Map(), pending = [], updates = [];
        for (const n of notes) {
            if (!rebuild && n.model === model && n.embeddingUrl === url && valid(n.embedding)) vectors.set(n.id, n.embedding);
            else pending.push(n);
        }
        // 同一批先算查询再算缺项，按 OpenAI 的 index 还原乱序结果。
        const rows = rebuild ? pending : [null, ...pending];
        for (let i = 0; i < rows.length; i += 32) {
            kernel.guard();
            signal.throwIfAborted();
            const batch = rows.slice(i, i + 32);
            const request = fetchImpl ?? host?.window?.fetch?.bind(host.window);
            const response = await request(url, {
                method: 'POST', signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model, input: batch.map(n => n ? noteText(n) : query) }),
            });
            if (!response.ok) return null;
            const { data } = await response.json();
            if (!Array.isArray(data) || data.length !== batch.length) return null;
            data.sort((a, b) => a.index - b.index);
            for (const [j, n] of batch.entries()) {
                const { index, embedding } = data[j];
                if (index !== j || !valid(embedding)) return null;
                vectors.set(n?.id, embedding);
                if (n) updates.push({ id: n.id, hash: noteHash(n), embedding, model, embeddingUrl: url });
            }
        }
        const scores = new Map();
        if (!rebuild) for (const n of notes) {
            const similarity = cosine(vectors.get(undefined), vectors.get(n.id));
            if (similarity >= 0.35) scores.set(n.id, similarity);
        }
        signal.throwIfAborted();
        kernel.guard();
        if (updates.length) context.updates?.push(...updates);
        return scores;
    });
}

// 只在同档、同模型、同文本上提交。等待请求时的用户修改优先。
export function saveEmbeddings(t, updates, raw) {
    if (!updates?.length) return;
    const { url, model } = notebookOptions(raw);
    const current = new Map(t.notebook?.map(n => [n.id, n]));
    for (const row of updates) {
        const n = current.get(row.id);
        if (!n || n.deleted || row.hash !== noteHash(n) || model !== row.model || url !== row.embeddingUrl) continue;
        Object.assign(n, { embedding: row.embedding, model, embeddingUrl: url });
    }
}

export async function recallNotes(context) {
    const { query = '', k = RECALL_LIMIT, trace = {}, rebuild, now } = context;
    delete trace.model;
    delete trace.layer;
    const notes = (context.notes ?? []).filter(n => !n.deleted);
    const options = notebookOptions(context.options);
    const args = { ...context, notes, options, k };
    const { mode, url, model } = options;
    trace.attempts = [];
    if (options.mode === 'all') {
        if (rebuild) throw Error('现在是整本都带，用不着索引');
        return rankNotes(notes, query, k, { options, trace });
    }
    let scores;
    if (notes.length && (query || rebuild)) {
        if (mode === 'auto' && context.host?.vector) {
            trace.attempts.push('transformers');
            scores = await tavernScores(args);
            if (scores) trace.layer = 'transformers';
        }
        if (!scores && mode !== 'local' && url && model && context.kernel.isEnabled() && !context.signal?.aborted) {
            trace.attempts.push('endpoint');
            scores = await endpointScores(args);
            if (scores?.size || (scores && rebuild)) Object.assign(trace, { layer: 'endpoint', model });
            else scores = null;
        }
    }
    if (rebuild) {
        if (!scores) throw Error('索引未建成，请检查嵌入服务和模型。仍可使用关键词检索。');
        return [];
    }
    if (!scores) {
        trace.attempts.push('local');
        trace.layer = 'local';
    }
    return rankNotes(notes, query, k, { scores, now, options, trace });
}
