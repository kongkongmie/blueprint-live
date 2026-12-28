import { knownMessage } from '../core/bond/state.js';
import { readReplyMetadata } from '../transport/adapters/reply-metadata.js';
import { storyChatKey } from '../core/story-chat-key.js';
import { isBlankNote, tokenize } from './output-protocol.js';
// 手机软小结：每满约 40 条新消息或跨日满 10 条时，只把上次游标之后的新消息压成日记体小结，并可顺带抽出剧情相关纪事。
// 遵循三层可见性裁剪与外部可管理提示词；仅在存在副 API 时运行，绝不偷用主 API。
import { categories, memoryWork, notesOn, putNote, setRelation, noteFrom } from './notebook.js';
import { selectVisibleContext } from '../core/visibility.js';
import { feedAudience, feedMemories, visiblePosts } from '../social/feed-store.js';
import { refundBudget, reserveBudget } from '../realtime/budget.js';
import { resolveZoneParts } from '../realtime/clocks.js';
import { makeId } from '../storage/basics.js';
import { createChronicle } from './agreements.js';
import { stripThinking } from './line-protocol.js';
import { unfoldBlocks } from './reply-blocks.js';
import { messageLine } from './message-format.js';
import { buildTask } from './request.js';
import { renderTemplate, resolvePrompt } from './prompts.js';

export function getUnsummarizedMessages(thread) {
    const msgs = (thread?.hotMessages ?? []).filter(m => knownMessage(m) && m.deliveryState === 'sent' && m.kind !== 'sep');
    const cursorId = thread?.softSummaryCursor?.lastMsgId;
    if (!cursorId) return msgs;
    const idx = msgs.findIndex(m => m.id === cursorId);
    if (idx >= 0) return msgs.slice(idx + 1);
    // 游标消息已随历史分片归档：热区剩下的全是游标之后的新消息
    if ((thread?.archiveShards ?? []).some(sh => sh && sh.lastMsgId === cursorId)) return msgs;
    // 游标那条消息已不在热区（被撤回）：只取最近一次小结之后的新消息，绝不把整段历史重新总结一遍
    const lastAt = Math.max(0, ...(thread?.softSummaries ?? []).map(s => Number(s.createdAt) || 0));
    return lastAt > 0 ? msgs.filter(m => (m.createdAt ?? 0) > lastAt) : msgs;
}

export function shouldSummarizeThread(thread, { threshold = 40, todayStr = '', offsetMinutes, force = false } = {}) {
    const delta = getUnsummarizedMessages(thread);
    if (!delta.length) return false;
    if (force) return delta.length >= 4;
    if (delta.length >= threshold) return true;
    if (todayStr && delta.length >= 10) {
        const lastDate = thread?.softSummaryCursor?.lastSummaryDate;
        if (lastDate && lastDate !== todayStr) return true;
        if (!lastDate && Number.isFinite(delta[0]?.createdAt)) {
            const firstDate = resolveZoneParts(delta[0].createdAt, { offsetMinutes }).dateStr;
            if (firstDate && firstDate !== todayStr) return true;
        }
    }
    return false;
}

export function parseSoftSummaryReply(raw) {
    const notes = [], diaryLines = [], chrLines = [];
    let change;
    for (const token of tokenize(unfoldBlocks(stripThinking(raw)), 'summary')) {
        const { keyword, body } = token, note = noteFrom(token);
        if (!body || isBlankNote(body)) continue;
        if (keyword === '关系变化') {
            const parts = body.split(/[｜|]/).map(s => s.trim());
            if (parts.length === 2 && parts.every(Boolean)) change = { reason: parts[0], text: parts[1] };
        } else if (keyword === '小结') diaryLines.push(body);
        else if (keyword === '纪事') chrLines.push(body);
        else if (note) notes.push(note);
        else if (!keyword && !diaryLines.length && !chrLines.length) diaryLines.push(body);
    }
    return { ...(notes.length && { notes }), ...(change && { change }), diaryText: diaryLines.join(' ').trim(), chronicleText: chrLines.join(' ').trim() };
}

const truncatedDays = new WeakMap();
const inflight = new Set(); // 同一线程同时只跑一次小结（自动 tick 与手动「整理」撞车会重复总结同一段）

export async function summarizeThread({ threadId, store, getState, subApi, kernel, clock, getSettings, bus, dateStr = '', offsetMinutes, force = false, consumeBudget = true, current = () => true } = {}) {
    if (!kernel.isEnabled()) return { summarized: false, reason: 'disabled' };
    if (!subApi.status({ manual: false }).backgroundAllowed) return { summarized: false, reason: 'no_subapi' };
    const lockKey = `${threadId}`;
    if (inflight.has(lockKey)) return { summarized: false, reason: 'busy' };
    inflight.add(lockKey);
    try {
        return await summarizeLocked({ threadId, store, getState, subApi, kernel, clock, getSettings, bus, dateStr, offsetMinutes, force, consumeBudget, current });
    } finally { inflight.delete(lockKey); }
}

async function summarizeLocked({ threadId, store, getState, subApi, kernel, clock, getSettings, bus, dateStr, offsetMinutes, force, consumeBudget, current }) {
    const settings = getSettings();
    const now = clock.now();
    const today = dateStr || resolveZoneParts(now, { offsetMinutes }).dateStr;
    const view = getState();
    const vis = selectVisibleContext(view, { kind: 'dm', contactId: threadId });
    const contact = vis.contacts[threadId];
    const thread = vis.threads[threadId];
    if (!contact || !thread) return { summarized: false, reason: 'missing' };

    const switched = () => storyChatKey(store.getPhoneState().contacts[threadId]?.homeChat) !== storyChatKey(contact.homeChat)
        || store.getPhoneState().threads[threadId]?.branchId !== thread.branchId; // 小结途中换了聊天分支
    const threshold = settings.rules?.softSummaryEvery ?? 40;
    if (!shouldSummarizeThread(thread, { threshold, todayStr: today, offsetMinutes, force })) {
        return { summarized: false, reason: 'not_due' };
    }

    const key = JSON.stringify([store.getLifeId?.(), threadId, storyChatKey(contact.homeChat), thread.branchId]);
    let blocked = truncatedDays.get(kernel);
    if (blocked?.date !== today) truncatedDays.set(kernel, blocked = { date: today, threads: new Set() });
    if (!force && blocked.threads.has(key)) return { summarized: false, reason: 'truncated_today' };

    if (consumeBudget) {
        const b = await reserveBudget({ store, getSettings, subApi, kernel, dateStr: today });
        if (!b.ok) return { summarized: false, reason: b.reason };
    }

    // 预算落盘期间可能发生撤回，按当前仍在热区的消息构建本次小结。
    const refund = () => (consumeBudget ? refundBudget({ store, dateStr: today }) : null);
    if (switched() || !current()) { await refund(); return { summarized: false, reason: 'switched' }; }
    const latest = selectVisibleContext(getState(), { kind: 'dm', contactId: threadId });
    const delta = getUnsummarizedMessages(latest.threads[threadId]);
    if (!delta.length) return { summarized: false, reason: 'not_due' };
    const name = contact.name;
    const posts = visiblePosts(view, feedAudience(view, threadId));
    const memories = feedMemories(posts, thread.softSummaries?.at(-1)?.createdAt, view.feed).map(m => m.text);
    const messagesText = [...delta.map(m => messageLine(m, m.speaker || name, view.user?.displayName || undefined)), ...memories].join('\n');
    const t0 = latest.threads[threadId];
    const remember = t0.kind !== 'group' && notesOn(t0) && settings.prompts?.layouts?.dm?.some(b => b.id === 'notebook_rules' && b.enabled);
    const relation = t0.kind !== 'group' && (t0.relationNow || notesOn(t0)) && !t0.relationNow?.locked
        && settings.prompts?.layouts?.dm?.some(b => b.id === 'relation_now' && b.enabled);
    const { messages } = buildSummaryRequest(settings, { charName: name, userName: view.user?.displayName, dateText: today, messagesText, group: t0.kind === 'group', relation, current: t0.relationNow?.text, remember });

    let res;
    try {
        res = await memoryWork(bus, 'summary', () => subApi.request({ messages,
            purpose: 'live-bg', priority: 'background', manual: false }));
    } catch (error) {
        if (error?.notSent) await refund();
        throw error;
    }
    if (!kernel.isEnabled()) return { summarized: false, reason: 'disabled' };
    if (switched() || !current()) return { summarized: false, reason: 'switched' };
    if (/^(length|max_tokens)$/i.test(readReplyMetadata(res).finishReason ?? '')) {
        blocked.threads.add(key);
        return { summarized: false, reason: 'truncated' };
    }
    const parsed = parseSoftSummaryReply(res.text);
    if (!parsed.diaryText) return { summarized: false, reason: 'empty' };

    const sumId = makeId('sum', now);
    const fromMsgId = delta[0].id;
    const toMsgId = delta[delta.length - 1].id;
    let chr = null;
    await store.mutatePhone(p => {
        const t = p.threads[threadId];
        if (!t || !kernel.isEnabled() || switched() || !current()) return;
        if (relation && parsed.change && t.relationNow?.text === t0.relationNow?.text) {
            setRelation(t, parsed.change.text, now, parsed.change.reason);
        }
        if (remember && notesOn(t)) {
            const source = delta.findLast(m => m.from === 'me')?.id;
            if (source) for (const note of parsed.notes ?? []) putNote(t, note, source, now);
        }
        if (parsed.chronicleText) {
            chr = createChronicle({
                now,
                text: parsed.chronicleText,
                contactId: threadId,
                source: 'soft_summary_plot',
                msgId: toMsgId,
                homeChatId: p.contacts[threadId]?.homeChat?.chatId ?? null,
            });
            chr.sourceMsgRange = { fromMsgId, toMsgId };
            p.chronicles.push(chr);
        }
        t.softSummaries ??= [];
        t.softSummaries.push({
            id: sumId,
            createdAt: now,
            range: { fromMsgId, toMsgId },
            diaryText: parsed.diaryText,
            ...(chr ? { promotedChronicleId: chr.id } : {}),
        });
        t.softSummaryCursor = { lastMsgId: toMsgId, newMessagesSince: 0, lastSummaryDate: today };
    });

    bus?.emit?.('summary:created', { threadId, summaryId: sumId, chronicleId: chr?.id ?? null });
    if (chr) bus?.emit?.('chronicle:changed', { chronicleId: chr.id, status: 'active' });
    return { summarized: true, summaryId: sumId, diaryText: parsed.diaryText, chronicleId: chr?.id ?? null };
}

export function buildSummaryRequest(settings, { charName, userName, dateText, messagesText, group = false, relation, current, remember }) {
    const id = group ? 'soft_summary_group' : 'soft_summary';
    const vars = { charName, dateText, messagesText };
    return buildTask(settings, 'summary', {
        source: () => renderTemplate(resolvePrompt(id, settings).user, vars),
        task: tpl => tpl(id, vars),
        relation_rules: tpl => relation && tpl('summary_relation', { current: current || '尚未确认' }),
        notebook_rules: tpl => remember && tpl('notebook_rules', { categories: categories.join('、') }),
    }, { charName, userName });
}
