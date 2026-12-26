import { readFloor } from '../../storage/floor-replay.js';
import { storable } from '../floor-rich.js';
import { reject } from './floor-context.js';

export function createFloorDrafts(floor, position, { perform }) {
    const { ctx, host, kernel, bus, store, state, changed } = floor;
    const { locate, gateOf, viewIndexOf, aliasOf, status, scope, idsAt } = position;

    function draftFloorOf(index, row, swipeId = row?.swipe_id) {
        const id = swipeId ?? 0;
        return [index, id, row?.swipe_info?.[id]?.send_date ?? row?.send_date ?? null];
    }

    function draftChatKey(chatId, raw = host.getCardRawSources?.(), home = host.getHomeChatRef?.()) {
        return JSON.stringify([chatId, raw?.avatar || home?.avatar || raw?.charName || home?.charName]);
    }

    function draftTargetAt(loc, index, threadId, generation = null) {
        const row = loc.rows[index];
        const floor = generation?.floor ?? draftFloorOf(index, row);
        const chatKey = draftChatKey(loc.chatId, loc.raw, loc.home);
        const key = JSON.stringify([chatKey, floor, threadId]);
        return { chatId: loc.chatId, chatKey, key, index, row, threadId, swipeId: floor[1], generation };
    }

    function draftTarget(threadId) {
        const loc = locate();
        if (!gateOf(loc, threadId)) return null;
        const index = viewIndexOf(loc);
        return draftTargetAt(loc, index, aliasOf(loc, threadId), index === loc.latest ? state.gen : null);
    }

    function floorDrafts(target) {
        let drafts = store.getChatState(target.chatId).floorDrafts?.[target.key] ?? [];
        for (const buffer of state.bufferedDrafts) {
            if (buffer.target.key === target.key) drafts = applyDraftEdits(drafts, buffer);
        }
        if (!drafts.length) return drafts;
        // 发出的消息沿用草稿 ID，保存成功后即使清理草稿失败也不会重发。
        const swipeId = target.swipeId === (target.row.swipe_id ?? 0) ? target.row.swipe_id : target.swipeId;
        const entries = readFloor(target.row, swipeId)?.entries ?? [];
        const sent = new Set(entries.filter(entry => entry.type === 'round').flatMap(entry => entry.input.map(message => message.id)));
        return drafts.filter(draft => !sent.has(draft.id));
    }

    function draftError(st) {
        if (st.historical) return '正在回看历史楼，手机只读；回到最新楼才能操作';
        if (st.readOnly && !st.generating) return '这楼正文没有写摘要，手机暂时只能看';
        return null;
    }

    function assertDraftTarget(target, threadId) {
        const active = draftTarget(threadId);
        if (!target || target.key !== active?.key || target.row !== active.row || target.generation !== active.generation) {
            throw reject('当前聊天、楼层或候选已变化，请刷新后重试');
        }
        const error = draftError(status());
        if (error) throw reject(error);
    }

    async function queueFloorDraft(threadId, target, draft) {
        assertDraftTarget(target, threadId);
        draft = storable(draft);
        if (target.generation) {
            bufferAt(target).added.push(draft);
            return;
        }
        return writeDrafts(target, chat => { ((chat.floorDrafts ??= {})[target.key] ??= []).push(draft); });
    }

    async function removeFloorDraft(threadId, target, draftId) {
        assertDraftTarget(target, threadId);
        if (!floorDrafts(target).some(draft => draft.id === draftId)) return false;
        if (target.generation) {
            bufferAt(target).removed.add(draftId);
            return true;
        }
        for (const buffer of state.bufferedDrafts) {
            if (buffer.target.key === target.key) buffer.removed.add(draftId);
        }
        return writeDrafts(target, chat => {
            const drafts = chat.floorDrafts?.[target.key] ?? [];
            setFloorDrafts(chat, target.key, drafts.filter(draft => draft.id !== draftId));
            return drafts.some(draft => draft.id === draftId);
        });
    }

    function writeDrafts(target, update) {
        return store.mutateChat(chat => {
            if (draftChatKey(host.getChatId()) !== target.chatKey) throw reject('当前正文已切换，请重新操作');
            return update(chat);
        }, target.chatId);
    }

    function setFloorDrafts(chat, key, drafts) {
        if (drafts.length) (chat.floorDrafts ??= {})[key] = drafts;
        else if (chat.floorDrafts) delete chat.floorDrafts[key];
    }

    function bufferAt(target) {
        const drafts = target.generation.drafts;
        if (!drafts.has(target.key)) {
            const buffer = { target, added: [], removed: new Set() };
            state.bufferedDrafts.add(buffer);
            drafts.set(target.key, buffer);
        }
        return drafts.get(target.key);
    }

    function applyDraftEdits(drafts, { added, removed }) {
        const existing = new Set(drafts.map(draft => draft.id));
        return [...drafts, ...added.filter(draft => !existing.has(draft.id))].filter(draft => !removed.has(draft.id));
    }

    function saveRetainedDrafts() {
        const chatKey = draftChatKey(host.getChatId());
        const retained = [...state.bufferedDrafts].filter(buffer => !buffer.saving && buffer.target.chatKey === chatKey);
        if (!retained.length || state.gen) return;
        state.draftFlush = settleDrafts(null, null, retained, []);
    }

    /** 手机上点「发送」：草稿整批成为本层一轮；正文生成中则先记下，等本层落定再发。 */
    async function sendDrafts({ threadId, draftIds = [], confirmLargePrompt, confirmation } = {}, target = draftTarget(threadId), queued = null) {
        if (!kernel.isEnabled()) throw reject('请先打开 Live 总开关');
        const st = status();
        if (confirmLargePrompt === true) {
            const ticket = state.largePromptConfirmation;
            const s = scope({ threadId });
            if (!ticket || !confirmation || ticket.confirmation !== confirmation || !target || !s || state.gen || st.readOnly
                || ticket.chatId !== s.chatId || ticket.threadId !== threadId || ticket.index !== s.index
                || ticket.row !== s.row || ticket.mes !== s.row.mes || ticket.swipeId !== s.row.swipe_id
                || ticket.version !== s.snapshot?.version) {
                throw reject('确认已失效，请回到当前楼重新发送；草稿仍在');
            }
            state.largePromptConfirmation = null;
            return finishDrafts(threadId, target, ticket.draftIds, ticket.tokens);
        }
        if (st.unsupportedGroup) throw reject('同层手机暂不支持酒馆原生群聊');
        if (!st.active) throw reject('当前剧情没有可用的角色正文楼');
        if (!target) throw reject('当前楼层没有这个会话');
        assertDraftTarget(target, threadId);
        if (target.generation) {
            return new Promise(resolve => {
                state.deferred.push({ threadId, target, draftIds: [...draftIds], queued, resolve });
                changed();
                bus.emit('draft:changed', { threadId, op: 'deferred', count: draftIds.length + (queued ? 1 : 0) });
            });
        }
        const extra = queued && await queued;
        return finishDrafts(threadId, target, extra ? [...draftIds, extra.id] : draftIds);
    }
    async function finishDrafts(threadId, target, draftIds, confirmedTokens) {
        assertDraftTarget(target, threadId);
        const ids = new Set(draftIds);
        const drafts = floorDrafts(target).filter(d => ids.has(d.id));
        if (confirmedTokens != null && drafts.length !== ids.size) throw reject('草稿已变化，请重新发送');
        if (!drafts.length) return { kept: true };
        const result = await perform({ payloads: drafts, threadId, draftIds,
            confirmLargePrompt: confirmedTokens != null, confirmedTokens }, 'send', true);
        try {
            await writeDrafts(target, chat => {
                const drafts = chat.floorDrafts?.[target.key] ?? [];
                setFloorDrafts(chat, target.key, drafts.filter(d => !ids.has(d.id)));
            });
        } catch (error) {
            ctx.logger?.warn?.('[蓝图Live] 同层消息已发送，草稿清理失败', error);
        }
        bus.emit('draft:changed', { threadId, op: 'committed', count: drafts.length });
        return result;
    }

    async function settleDrafts(loc, index, buffers, waiting) {
        const destinations = new Map(loc ? idsAt(loc, index).map(id => [id, draftTargetAt(loc, index, id)]) : []);
        const epoch = state.viewEpoch;
        const row = loc?.rows[index];
        const swipeId = row?.swipe_id;
        const valid = () => epoch === state.viewEpoch && row
            && host.getChat()?.[index] === row && row.swipe_id === swipeId;
        const batches = new Map();
        function addBatch(target, ids) {
            if (!batches.has(target.key)) batches.set(target.key, { target, ids: new Set() });
            for (const id of ids) batches.get(target.key).ids.add(id);
        }
        for (const buffer of buffers) {
            buffer.saving = true;
            addBatch(buffer.target, buffer.added.map(draft => draft.id));
        }
        const ready = [];
        for (const item of waiting) {
            if (!destinations.has(item.target.threadId)) {
                item.resolve({ kept: true });
                continue;
            }
            try {
                const extra = item.queued && await item.queued;
                if (extra) item.draftIds.push(extra.id);
                addBatch(item.target, item.draftIds);
                ready.push(item);
            } catch (error) {
                item.resolve({ failed: true, error });
            }
        }
        const moves = [...batches.values()].flatMap(({ target, ids }) => {
            const next = destinations.get(target.threadId);
            return !next || next.key === target.key ? [] : [{ target, next, ids }];
        });
        try {
            const origin = buffers[0]?.target ?? moves[0]?.target;
            if (origin) {
                await writeDrafts(origin, chat => {
                    for (const buffer of buffers) {
                        const key = buffer.target.key;
                        setFloorDrafts(chat, key, applyDraftEdits(chat.floorDrafts?.[key] ?? [], buffer));
                    }
                    if (!valid()) return;
                    for (const { target, next, ids } of moves) {
                        const drafts = chat.floorDrafts?.[target.key] ?? [];
                        const moved = drafts.filter(draft => ids.has(draft.id));
                        if (!moved.length) continue;
                        setFloorDrafts(chat, next.key, [...(chat.floorDrafts?.[next.key] ?? []), ...moved]);
                        setFloorDrafts(chat, target.key, drafts.filter(draft => !ids.has(draft.id)));
                    }
                });
            }
        } catch (error) {
            for (const item of ready) item.resolve({ failed: true, error });
            return;
        } finally {
            for (const buffer of buffers) buffer.saving = false;
        }
        for (const buffer of buffers) state.bufferedDrafts.delete(buffer);
        changed();
        for (const item of ready) {
            if (!valid()) {
                item.resolve({ kept: true });
                continue;
            }
            try { item.resolve(await finishDrafts(item.threadId, destinations.get(item.target.threadId), item.draftIds)); }
            catch (error) { item.resolve({ failed: true, error }); }
        }
    }

    const flushNow = () => state.draftFlush;

    return { draftFloorOf, draftChatKey, draftTargetAt, draftTarget, floorDrafts, assertDraftTarget, queueFloorDraft, removeFloorDraft, writeDrafts, setFloorDrafts, saveRetainedDrafts, sendDrafts, settleDrafts, flushNow };
}
