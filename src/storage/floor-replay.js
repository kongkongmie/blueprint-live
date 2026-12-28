import { knownMessage } from '../core/bond/state.js';
export const FLOOR_KEY = 'blueprintLiveFloor';
export const DEFAULT_ORIGINAL_LIMIT = 300;
export const MAX_ORIGINAL_LIMIT = 1000;

/** 「记入剧情」写的旁白楼。它不算翻页，手机仍停在前面那层正文上。 */
export const isRecordRow = row => row?.extra?.blueprintLive?.kind === 'chronicle_record';

/** 酒馆冷启动时，欢迎页的问候可能塞进刚打开的角色聊天末尾；它不是系统楼，但也不是正文。 */
export const isGreetingRow = row => row?.extra?.type === 'assistant_message';

export function createFloor() {
    return { version: 0, entries: [] };
}

export function readFloor(row, swipeId = row?.swipe_id) {
    const extra = swipeId === row?.swipe_id
        ? row?.extra
        : row?.swipe_info?.[swipeId]?.extra;
    const floor = extra?.[FLOOR_KEY];
    return Number.isSafeInteger(floor?.version) && floor.version >= 0 && Array.isArray(floor.entries)
        ? floor
        : null;
}

// 只清理显示的补丁记录：不算「一轮」，不挡重抽，回退时保留。
const isHideEntry = entry => !!entry?.id?.startsWith('hide:');
// 用户对约定、红包、撤回等的操作同样不算「一轮」，但会随回退撤掉。
const isSideEntry = entry => isHideEntry(entry) || /^(agr|bond|feed|peek|set):/.test(entry?.id ?? '');
const lastIndex = entries => entries.findLastIndex(entry => !isSideEntry(entry));

export function lastFloorEntry(floor) {
    return floor?.entries[lastIndex(floor.entries)] ?? null;
}

// 回退时留下的记录：正文导入（原文还在）、显示清理、建群。改群名（set:）会撤掉。
export function survivesRollback(entry) {
    return !!entry?.id && (entry.id.startsWith('story:') || isHideEntry(entry)
        || (entry.type === 'event' && !isSideEntry(entry) && !entry.messages?.length && !entry.patches?.length
            && !!entry.events?.length && entry.events.every(event => event.group)));
}

/** 从 entryId 起撤掉本楼记录；返回 { kept, removed: [{ index, entry }] }。 */
export function splitRollback(entries, entryId) {
    const from = entries.findIndex(entry => entry?.id === entryId);
    const kept = [];
    const removed = [];
    entries.forEach((entry, index) => {
        if (from < 0 || index < from || survivesRollback(entry)) kept.push(entry);
        else removed.push({ index, entry });
    });
    return { kept, removed };
}

function originalLimit(value) {
    const n = value === '' || value == null ? NaN : Number(value);
    return Number.isFinite(n)
        ? Math.max(0, Math.min(MAX_ORIGINAL_LIMIT, Math.trunc(n)))
        : DEFAULT_ORIGINAL_LIMIT;
}

function addRecords(output, seen, records, source) {
    if (!Array.isArray(records)) return;
    for (const record of records) {
        if (!record?.id || seen?.has(record.id)) continue;
        seen?.add(record.id);
        output.push({ ...record, ...source });
    }
}

function validRecords(records) {
    return records == null || (Array.isArray(records) && records.every(record => record?.id));
}

function validPatches(patches) {
    return patches == null || (Array.isArray(patches)
        && patches.every(p => p?.id && p.set && typeof p.set === 'object' && !Array.isArray(p.set)));
}

function validReply(reply) {
    return !!reply?.id && Array.isArray(reply.messages) && (reply.messages.length > 0 || reply.ignoredAvatar === true || reply.events?.some(event => event.bond))
        && validRecords(reply.messages) && validRecords(reply.events) && validPatches(reply.patches);
}

function visibleRow(row) {
    return row && !row.is_system && !row.is_hidden && !row.extra?.isHidden && !isGreetingRow(row);
}

// 补丁只改路径上已有的消息，不新增记录；已处理过的红包、转账不再改状态。
function applyPatches(messages, patches) {
    for (const patch of Array.isArray(patches) ? patches : []) {
        if (!patch?.set || typeof patch.set !== 'object') continue;
        for (let at = 0; at < messages.length; at++) {
            const message = messages[at];
            if (message.id !== patch.id || (Object.hasOwn(patch.set, 'status') && message.status !== 'pending')) continue;
            messages[at] = { ...message, ...patch.set, id: patch.id };
        }
    }
}

// visible 接收带楼层与轮次来源的气泡，仅影响模型原文窗口。
// phoneByFloor 是完整楼层简记，传给角色前需要另行按来源检查可见性。
export function replayFloors(rows, {
    through = rows.length - 1, beforeFloor = rows.length, beforeReply, visible = () => true, limit, dedupeMessages = true,
} = {}) {
    const messages = [];
    const events = [];
    const seenMessages = dedupeMessages ? new Set() : null;
    const seenEvents = new Set();
    const phoneByFloor = {};
    let lastRound = null;
    let pendingInput = [];
    const targetFloor = beforeReply && readFloor(rows[beforeReply.floorIndex]);
    const targetExists = targetFloor?.entries.some(entry => entry?.type === 'round' && entry.id === beforeReply.roundId);
    const replyEnd = beforeReply ? beforeReply.floorIndex + Number(!!targetExists) : rows.length;
    const end = Math.min(through + 1, beforeFloor, replyEnd, rows.length);
    let replyFound = false;
    for (let floorIndex = 0; floorIndex < end && !replyFound; floorIndex++) {
        const row = rows[floorIndex];
        const floor = readFloor(row);
        if (!floor) continue;

        const notes = [];
        for (const entry of floor.entries) {
            if (!entry?.id) continue;
            const round = entry.type === 'round';
            const source = { floorIndex, swipeId: row.swipe_id, entryId: entry.id, roundId: round ? entry.id : null };
            const messageStart = messages.length;
            const eventStart = events.length;
            const stop = round && floorIndex === beforeReply?.floorIndex && entry.id === beforeReply.roundId;
            if (round) {
                addRecords(messages, seenMessages, entry.input, source);
                if (!stop) {
                    const selected = Array.isArray(entry.replies)
                        && entry.replies.find(reply => reply?.id === entry.selectedReplyId);
                    addRecords(messages, seenMessages, selected?.messages, source);
                    applyPatches(messages, selected?.patches);
                    addRecords(events, seenEvents, selected?.events, { ...source, replyId: selected?.id });
                }
                lastRound = { floorIndex, roundId: entry.id, selectedReplyId: entry.selectedReplyId };
            } else {
                addRecords(messages, seenMessages, entry.messages, source);
                addRecords(events, seenEvents, entry.events, source);
                applyPatches(messages, entry.patches);
            }

            const summaries = events.slice(eventStart).map(event => event.summary).filter(Boolean);
            if (summaries.length) notes.push(...summaries);
            else if (!stop) {
                for (const message of messages.slice(messageStart)) {
                    if (!knownMessage(message) || !message.text) continue;
                    const label = [message.threadName, message.speaker ?? message.senderName].filter(Boolean).join('｜');
                    notes.push(label ? `${label}：${message.text}` : message.text);
                }
            }
            if (stop) {
                replyFound = true;
                // 这一轮之后用户对更早消息的操作仍然算数。
                for (const later of floor.entries.slice(floor.entries.indexOf(entry) + 1)) {
                    if (isSideEntry(later)) applyPatches(messages, later.patches);
                }
                pendingInput = messages.slice(messageStart);
                break;
            }
        }
        if (notes.length) phoneByFloor[floorIndex] = notes.join('；');
    }

    // 仅撤回使对应的换头像失效；隐藏或清理聊天图不影响已复制的小图。
    const revoked = new Set(messages.filter(m => m.kind === 'retracted' && m.from === 'me').map(m => m.id));
    if (revoked.size) for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].kind === 'avatar' && revoked.has(messages[i].avatarSource)) messages.splice(i, 1);
    }
    const count = originalLimit(limit);
    const historyEnd = messages.length - pendingInput.length;
    const originals = count ? messages.slice(0, historyEnd).filter(m => knownMessage(m) && visible(m)).slice(-count) : [];
    originals.push(...pendingInput.filter(m => knownMessage(m) && visible(m)));
    return { messages, events, phoneByFloor, originals, lastRound, replyFound };
}

// 调用方在写回前还需核对聊天、正文候选和请求有效性；版本号属于当前候选。
export function updateFloor(rows, floorIndex, expectedVersion, operation) {
    const row = rows[floorIndex];
    if (!visibleRow(row) || row.is_user || rows.slice(floorIndex + 1).some(next => visibleRow(next) && !next.is_user && !isRecordRow(next)) || !operation) return null;
    const existing = row.extra?.[FLOOR_KEY];
    const floor = readFloor(row) ?? (existing == null ? createFloor() : null);
    if (!floor || floor.version !== expectedVersion || floor.version === Number.MAX_SAFE_INTEGER) return null;

    let copy;
    try { copy = structuredClone(operation); } catch { return null; }
    const { type, entry, roundId, reply, replyId } = copy;
    let entries = floor.entries.slice();
    let rolledBack; // 只留最近一次回退；任何别的写入都会作废它
    if (type === 'rollback') {
        const split = splitRollback(entries, copy.entryId);
        if (!split.removed.length) return null;
        entries = split.kept;
        rolledBack = { version: floor.version + 1, entries: split.removed, drafts: copy.drafts ?? [] };
    } else if (type === 'undoRollback') {
        const saved = floor.rolledBack;
        if (saved?.version !== floor.version || !saved.entries?.length) return null;
        for (const item of saved.entries) entries.splice(item.index, 0, item.entry);
    } else if (type === 'storyImport') {
        if (!entry?.id || !validRecords(entry.messages)) return null;
        for (let i = entries.length - 1; i >= 0; i--) if (entries[i].id?.startsWith('story:r21-')) entries.splice(i, 1);
        const at = entries.findIndex(e => e.id === entry.id);
        const replacement = entry.messages?.length ? [{ ...entry, type: 'event' }] : [];
        if (at < 0 && !replacement.length && entries.length === floor.entries.length) return null;
        if (at < 0) entries.unshift(...replacement);
        else entries.splice(at, 1, ...replacement);
    } else if (type === 'round' || type === 'event') {
        if (!entry?.id || entries.some(current => current?.id === entry.id)) return null;
        if (type === 'round') {
            const replies = entry.replies ?? [];
            if (!Array.isArray(entry.input) || !entry.input.length || !validRecords(entry.input)
                || !Array.isArray(replies) || !replies.every(validReply)) return null;
            const ids = new Set(replies.map(candidate => candidate.id));
            if (ids.size !== replies.length) return null;
            const selectedReplyId = entry.selectedReplyId ?? replies.at(-1)?.id ?? null;
            if (selectedReplyId != null && !ids.has(selectedReplyId)) return null;
            entries.push({ id: entry.id, type, input: entry.input, replies, selectedReplyId });
        } else {
            const patches = entry.patches;
            if ((!entry.messages?.length && !entry.events?.length && !patches?.length)
                || !validRecords(entry.messages) || !validRecords(entry.events)
                || !validPatches(patches)) return null;
            // 动态超上限与查手机换记录时，顺手丢掉同类旧记录。
            if (Array.isArray(copy.prune)) entries = entries.filter(e => !(copy.prune.includes(e.id) && /^(feed:(auto|gen)|peek:cache):/.test(e.id)));
            entries.push({ id: entry.id, type, messages: entry.messages, events: entry.events, ...(patches?.length ? { patches } : {}) });
        }
    } else {
        const at = lastIndex(entries);
        const last = entries[at];
        if (last?.type !== 'round' || last.id !== roundId || !Array.isArray(last.replies)) return null;
        if (type === 'addReply') {
            if (!validReply(reply) || last.replies.some(candidate => candidate?.id === reply.id)) return null;
            entries[at] = { ...last, replies: [...last.replies, reply], selectedReplyId: reply.id };
        } else if (type === 'selectReply') {
            if (!replyId || last.selectedReplyId === replyId || !last.replies.some(candidate => candidate?.id === replyId)) return null;
            entries[at] = { ...last, selectedReplyId: replyId };
        } else {
            return null;
        }
    }
    const { rolledBack: _previous, ...rest } = floor;
    return { ...rest, version: floor.version + 1, entries, ...(rolledBack && { rolledBack }) };
}
