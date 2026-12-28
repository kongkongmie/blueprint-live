// api 子模块：手机会话历史归档分片（只封已被软小结覆盖的已发送消息，写一次永不修改，按需只读加载）。
// 模型请求（提示词 / 软小结 / 日程 / Live近况）绝不读取本模块的分片，仅在界面「查看更早」时按需加载。
import {
    buildShardPayload, clampHotLimit, extractShardMessages, isSealableMessage,
    planArchiveBatch, shardScopeKey, validateShardFileRef,
} from '../storage/archive.js';
import { deepFreeze, shardFileName } from '../storage/schema.js';
import { canRetract } from './retractions.js';
import { LiveError } from './errors.js';
import { storyChatKey } from './story-chat-key.js';

export function createArchiveModule(ctx) {
    const { host, store, kernel, clock, bus, logger = console, getSettings, getComposedState } = ctx;
    const inflight = new Map();
    const shardCache = new Map(); // fileRef -> deepFreeze(messages)，仅在主动只读加载时写入
    let offs = [];
    const windowSize = () => getSettings().rules.phoneHistoryLimit ?? 50;
    const eligible = threadId => msg => !canRetract(msg, clock.now())
        && !ctx.retractions?.api.isRetractionPending(threadId, msg.id);

    async function archiveThreadLocked(threadId, opts, lifeId, assertTarget) {
        const created = [];

        const scope = store.scoped(lifeId);
        let totalCount = 0;
        let stopReason = '';

        for (let round = 0; round < 50; round++) {
            if (!kernel.isEnabled()) { stopReason = 'disabled'; break; }
            assertTarget();
            const phone = scope.getPhoneState();
            const thread = phone?.threads?.[threadId];
            if (!thread) { stopReason = 'missing'; break; }

            const hotLimit = clampHotLimit(getSettings().rules?.hotMessageLimit);
            const plan = planArchiveBatch(thread, { hotLimit, minKeep: windowSize(), batchSize: opts.batchSize, eligibleMessage: eligible(threadId) });
            if (!plan) {
                stopReason = (thread.hotMessages?.length ?? 0) <= hotLimit ? 'below_limit' : 'none_eligible';
                break;
            }

            const contact = phone.contacts?.[threadId];
            const homeChatId = contact?.homeChat?.chatId ?? '';
            const homeKey = storyChatKey(contact?.homeChat);
            const fileName = shardFileName(shardScopeKey(threadId, lifeId == null ? homeChatId : lifeId + ':' + homeChatId), plan.seq);
            const payload = buildShardPayload({ threadId, homeChatId, plan, sealedAt: clock.now() });

            let fileRef;
            try {
                ({ fileRef } = await host.writeArchiveShard(fileName, payload));
            } catch (error) {
                logger.warn?.('[蓝图Live] 写入归档分片失败，热消息已保留', error);
                stopReason = 'write_failed';
                break;
            }

            if (!kernel.isEnabled()) { stopReason = 'disabled'; break; }

            assertTarget();
            const batch = new Map(plan.messages.map(m => [m.id, m]));
            const batchIds = new Set(batch.keys());
            let shardMeta = null;
            let aborted = '';
            try {
                await scope.mutatePhone(p => {
                    const t = p.threads?.[threadId];
                    if (storyChatKey(p.contacts[threadId]?.homeChat) !== homeKey) { aborted = 'switched'; return; }
                    if (!t) { aborted = 'missing'; return; }
                    t.archiveShards ??= [];
                    if (t.archiveShards.some(s => s && Number(s.seq) === plan.seq)) { aborted = 'conflict'; return; }
                    const hot = Array.isArray(t.hotMessages) ? t.hotMessages : [];
                    const sealableCount = hot.filter(m => {
                        const before = batch.get(m?.id);
                        return before && isSealableMessage(m, t) && eligible(threadId)(m)
                            && m.kind === before.kind && m.retracted?.seenByUser === before.retracted?.seenByUser;
                    }).length;
                    if (sealableCount !== batchIds.size) { aborted = 'conflict'; return; }

                    for (const m of batch.values()) if (m.kind === 'avatar') {
                        (t.archivedFaces ??= []).push({ kind: m.kind, avatar: m.avatar, createdAt: m.createdAt, from: m.from });
                    }
                    for (const { own, ownAt, createdAt } of batch.values()) if (own) (t.archivedOwn ??= []).push({ own, createdAt: ownAt ?? createdAt });
                    t.hotMessages = hot.filter(m => !m || !batchIds.has(m.id));
                    shardMeta = {
                        seq: plan.seq,
                        fileRef,
                        count: plan.count,
                        firstMsgId: plan.firstMsgId,
                        lastMsgId: plan.lastMsgId,
                        fromTs: plan.fromTs,
                        toTs: plan.toTs,
                    };
                    t.archiveShards.push(shardMeta);
                    t.archiveShards.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
                });
            } catch (error) {
                logger.warn?.('[蓝图Live] 归档索引保存失败，热消息已保留', error);
                stopReason = 'store_failed';
                break;
            }
            if (aborted) { stopReason = aborted; break; }
            created.push(shardMeta);
            totalCount += shardMeta.count;
        }

        const remaining = scope.getPhoneState()?.threads?.[threadId]?.hotMessages?.length ?? 0;
        if (created.length) bus.emit('archive:created', { threadId, shards: structuredClone(created), count: totalCount });

        const result = { archived: created.length > 0, shards: created, count: totalCount, remaining };
        if (created.length === 0) result.reason = stopReason || 'none_eligible';
        else if (stopReason === 'write_failed' || stopReason === 'store_failed') result.reason = stopReason;
        return result;
    }

    function archiveThread(threadId, opts = {}) {
        if (!kernel.isEnabled()) return Promise.resolve({ archived: false, reason: 'disabled', shards: [], count: 0 });
        if (!threadId) return Promise.resolve({ archived: false, reason: 'missing', shards: [], count: 0 });
        if (typeof host.writeArchiveShard !== 'function') {
            return Promise.resolve({ archived: false, reason: 'unsupported', shards: [], count: 0 });
        }
        const lifeId = threadId === 'brain' ? 'brain' : store.getLifeId();
        const key = () => storyChatKey(host.getHomeChatRef?.()) ?? host.getChatId?.();
        const expected = key();
        const assertTarget = () => {
            kernel.guardSession();
            if (lifeId == null && key() !== expected) throw new LiveError('storage', '聊天已切换，本次操作已放弃');
        };
        const prev = inflight.get(threadId) ?? Promise.resolve();
        const run = prev.then(() => archiveThreadLocked(threadId, opts, lifeId, assertTarget));
        const settled = run.catch(() => {});
        inflight.set(threadId, settled);
        return run.finally(() => {
            if (inflight.get(threadId) === settled) inflight.delete(threadId);
        });
    }

    function onNeedCheck(p) {
        const threadId = p?.threadId;
        if (!threadId || !kernel.isEnabled()) return;
        const hotLimit = clampHotLimit(getSettings().rules?.hotMessageLimit);
        const thread = (threadId === 'brain' ? store.scoped('brain').getPhoneState() : store.getPhoneState())?.threads?.[threadId];
        if (!thread || (thread.hotMessages?.length ?? 0) <= hotLimit) return;
        if (!planArchiveBatch(thread, { hotLimit, minKeep: windowSize(), eligibleMessage: eligible(threadId) })) return;
        archiveThread(threadId).catch(e => logger.warn?.('[蓝图Live] 自动归档分片失败', e));
    }

    const api = {
        getArchiveShards(threadId) {
            const list = getComposedState().threads?.[threadId]?.archiveShards ?? [];
            return list.slice().sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)).map(s => structuredClone(s));
        },
        async loadArchiveShard(threadId, seq) {
            const thread = getComposedState().threads?.[threadId];
            if (!thread) throw new LiveError('unknown', `找不到会话：${threadId}`);
            const targetSeq = Number(seq);
            const shard = (thread.archiveShards ?? []).find(s => Number(s?.seq) === targetSeq);
            if (!shard) throw new LiveError('unknown', `找不到第 ${seq} 段归档记录`);
            if (shard.content) {
                const messages = extractShardMessages(shard.content);
                if (!messages) throw new LiveError('storage', '归档分片内容格式无效');
                return { shard: structuredClone(shard), messages: structuredClone(messages) };
            }
            const scope = store.scoped();
            let ref;
            try { ref = validateShardFileRef(shard.fileRef); } catch {
                throw new LiveError('storage', '归档分片路径无效');
            }
            if (shardCache.has(ref)) {
                return { shard: structuredClone(shard), messages: structuredClone(shardCache.get(ref)) };
            }
            if (typeof host.readArchiveShard !== 'function') {
                throw new LiveError('storage', '当前环境不支持读取归档分片');
            }
            let raw;
            try {
                raw = await host.readArchiveShard(ref);
            } catch (cause) {
                throw new LiveError('storage', `读取历史分片失败：${cause?.message ?? cause}`, { cause });
            }
            const extracted = extractShardMessages(raw);
            if (!extracted) throw new LiveError('storage', '归档分片内容格式无效');
            const frozen = deepFreeze(structuredClone(extracted));
            shardCache.set(ref, frozen);
            return { shard: structuredClone(shard), messages: structuredClone(frozen) };
        },
        archiveThread,
    };

    const module = {
        id: 'archive',
        activate() {
            if (offs.length) return;
            offs.push(bus.on('message:added', onNeedCheck));
            offs.push(bus.on('summary:created', onNeedCheck));
        },
        deactivate() {
            for (const off of offs) off?.();
            offs = [];
        },
        dispose() {
            for (const off of offs) off?.();
            offs = [];
            shardCache.clear();
        },
    };

    return { api, module, archiveThread };
}
