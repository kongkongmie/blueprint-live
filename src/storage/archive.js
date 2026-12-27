import { knownMessage } from '../core/bond/state.js';
// 纯归档逻辑（无 DOM、无网络、无持久化副作用）：判定哪些已软小结热消息可封入历史分片、生成分片计划与载体。
export const DEFAULT_HOT_LIMIT = 300;
export const MIN_HOT_LIMIT = 100;
export const MAX_HOT_LIMIT = 1000;
export const DEFAULT_SHARD_BATCH = 100;
export const MIN_HOT_KEEP = 50;
export const SHARD_FILE_RE = /^bp-live-[A-Za-z0-9_-]+-\d+\.json$/;
export const SHARD_REF_RE = /^\/user\/files\/bp-live-[A-Za-z0-9_-]+-\d+\.json$/;

export function clampHotLimit(value) {
    const num = value === null || value === undefined || value === '' ? NaN : Number(value);
    return Number.isFinite(num)
        ? Math.min(MAX_HOT_LIMIT, Math.max(MIN_HOT_LIMIT, Math.trunc(num)))
        : DEFAULT_HOT_LIMIT;
}

/** 根据 threadId 与所属正文 chatId 生成稳定 ASCII 扁平前缀（防同卡多角色或同名异卡碰撞）。 */
export function shardScopeKey(threadId, homeChatId = '') {
    const input = `${homeChatId || 'phone'}::${String(threadId ?? '')}`;
    let fnv = 0x811c9dc5;
    let djb = 5381;
    for (const ch of input) {
        const cp = ch.codePointAt(0);
        fnv = Math.imul(fnv ^ cp, 0x01000193) >>> 0;
        djb = (((djb << 5) + djb) ^ cp) >>> 0;
    }
    return `t${fnv.toString(36)}_${djb.toString(36)}`;
}

export function validateShardFileRef(fileRef) {
    const clean = String(fileRef ?? '');
    if (!SHARD_REF_RE.test(clean)) throw new TypeError(`非法分片路径：${clean}`);
    return clean;
}

/** 仅允许已落定 sent 的消息进分片；草稿、待发送、失败、忙线/睡着暂留及进行中 turn 一律不封。 */
export function isSealableMessage(msg, thread) {
    if (!knownMessage(msg) || typeof msg !== 'object') return false;
    if (typeof msg.id !== 'string' || !msg.id) return false;
    if (msg.draft) return false;
    if (msg.deliveryState !== 'sent') return false;
    // 正文正则 21 导入的消息跟着正文楼层走（重 roll / 删楼要能作废），且导入去重只看热区：永远留在热区，不封
    if (msg.origin === 'story_regex21') return false;
    const pendingIds = thread?.pendingTurn?.userMsgIds;
    if (Array.isArray(pendingIds) && pendingIds.includes(msg.id)) return false;
    return true;
}

/** 找出热区里已被软小结游标覆盖、且可封存的旧消息（保持热区原有顺序）。 */
export function getSummarizedSealableMessages(thread) {
    const hot = Array.isArray(thread?.hotMessages) ? thread.hotMessages : [];
    const cursorId = thread?.softSummaryCursor?.lastMsgId;
    if (!cursorId || !hot.length) return [];

    const shards = Array.isArray(thread?.archiveShards) ? thread.archiveShards : [];
    let covered = null;
    const cursorIdx = hot.findIndex(m => m?.id === cursorId);
    if (cursorIdx >= 0) {
        covered = hot.slice(0, cursorIdx + 1);
    } else if (shards.some(sh => sh && sh.lastMsgId === cursorId)) {
        return [];
    } else {
        const summaries = Array.isArray(thread?.softSummaries) ? thread.softSummaries : [];
        const latestSum = summaries.at(-1);
        const toId = latestSum?.range?.toMsgId;
        const toIdx = toId ? hot.findIndex(m => m?.id === toId) : -1;
        if (toIdx >= 0) {
            covered = hot.slice(0, toIdx + 1);
        } else if (toId && shards.some(sh => sh && sh.lastMsgId === toId)) {
            return [];
        } else {
            const lastAt = Math.max(0, ...summaries.map(s => Number(s?.createdAt) || 0));
            if (lastAt <= 0) return [];
            covered = hot.filter(m => m && (Number(m.createdAt) || 0) <= lastAt);
        }
    }
    return covered.filter(m => isSealableMessage(m, thread));
}

/** 规划一批归档分片；不超限、无可封消息或受热区最低保留数限制时返回 null。 */
export function planArchiveBatch(thread, { hotLimit = DEFAULT_HOT_LIMIT, batchSize = DEFAULT_SHARD_BATCH, minKeep, eligibleMessage = () => true } = {}) {
    const limit = clampHotLimit(hotLimit);
    const hot = Array.isArray(thread?.hotMessages) ? thread.hotMessages : [];
    if (hot.length <= limit) return null;

    const keep = minKeep ?? Math.min(MIN_HOT_KEEP, Math.floor(limit / 2));
    const maxCanRemove = Math.max(0, hot.length - keep);
    if (maxCanRemove <= 0) return null;

    // 用具体消息保护近期窗口。旧记录中可能有不可封存的导入或失败消息，仅限总数会误封近期原文。
    const recent = new Set(keep > 0 ? hot.filter(m => m.deliveryState !== 'failed' && m.deliveryState !== 'pending')
        .slice(-keep).map(m => m.id) : []);
    const eligible = getSummarizedSealableMessages(thread).filter(m => !recent.has(m.id) && eligibleMessage(m));
    if (!eligible.length) return null;

    const batchCap = Math.max(1, Math.trunc(Number(batchSize) || DEFAULT_SHARD_BATCH));
    const take = Math.min(batchCap, eligible.length, maxCanRemove);
    if (take <= 0) return null;

    const batch = eligible.slice(0, take).map(m => structuredClone(m));
    const existingShards = Array.isArray(thread?.archiveShards) ? thread.archiveShards : [];
    const seq = Math.max(0, Number(thread?.shardFloor) || 0, ...existingShards.map(s => Number(s?.seq) || 0)) + 1;
    const times = batch.map(m => Number(m.createdAt)).filter(Number.isFinite);
    const fromTs = times.length ? Math.min(...times) : 0;
    const toTs = times.length ? Math.max(...times) : 0;

    return {
        seq,
        count: batch.length,
        firstMsgId: batch[0].id,
        lastMsgId: batch[batch.length - 1].id,
        fromTs,
        toTs,
        messages: batch,
    };
}

export function buildShardPayload({ threadId, homeChatId = '', plan, sealedAt = Date.now() }) {
    return {
        kind: 'blueprint-live-archive-shard',
        version: 1,
        threadId: String(threadId),
        ...(homeChatId ? { homeChatId: String(homeChatId) } : {}),
        seq: plan.seq,
        sealedAt,
        count: plan.count,
        firstMsgId: plan.firstMsgId,
        lastMsgId: plan.lastMsgId,
        fromTs: plan.fromTs,
        toTs: plan.toTs,
        messages: plan.messages,
    };
}

export function extractShardMessages(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object' && Array.isArray(raw.messages)) return raw.messages;
    return null;
}

/** 收集删除某联系人时可安全清理的独占分片路径（排除仍被其他线程引用的共享分片）。 */
export function collectDeletableShardRefs(phone, contactId) {
    const targetShards = [phone?.threads?.[contactId], ...(phone?.chatBranches?.[contactId]?.list ?? []).map(b => b.thread)].flatMap(t => t?.archiveShards ?? []);
    if (!targetShards.length) return [];
    const otherRefs = new Set();
    for (const slots of Object.values(phone?.otherSaves ?? {})) {
        for (const slot of Object.values(slots)) for (const sh of slot.thread?.archiveShards ?? []) otherRefs.add(sh.fileRef);
    }
    for (const [tid, t] of Object.entries(phone?.threads ?? {})) {
        if (tid === contactId) continue;
        for (const sh of t?.archiveShards ?? []) {
            if (sh?.fileRef) otherRefs.add(sh.fileRef);
        }
    }
    const out = [];
    const seen = new Set();
    for (const sh of targetShards) {
        const ref = sh?.fileRef;
        if (!ref || seen.has(ref) || otherRefs.has(ref) || !SHARD_REF_RE.test(ref)) continue;
        seen.add(ref);
        out.push(ref);
    }
    return out;
}
