// 回溯失效守卫：用户在正文删楼 / 重生成 / 切候选后，Live 里引用了这些楼层的数据要失效或回退，
// 不得把已不存在的正文内容继续当事实喂给手机聊天。规则见 架构\01_数据契约.md 5.4。
//
// 受守卫的引用（都存 StoryFloorAnchor：楼号 + send_date + swipe_id + 正文前 60 字哈希）：
//   - contacts[*].meetingSession.storyRef  线下模式开场时正文落下的那一楼（引导句之后的 AI 楼）
//   - chronicles[*].storyRef               引用正史事件的纪事（现用：散场 meet_recap）
// 不受守卫（只是手机侧事实 / 时间标签，不抄正文内容）：约定、手机消息、storyTime 字符串。
// 手机聊天 / Live近况 的「读取位置」本来就是每轮现读最新楼层，不存副本，所以只要这两类引用被守住即可。
import { floorAnchor, locateAnchor } from '../memory/context-reader.js';
import { chronicleHomeChatId, isContactHomeChat, isPhoneChronicle } from './state-view.js';

export const STORY_INVALID = 'story_changed'; // 纪事被守卫置为 invalidated 时写在 invalidReason 里，便于原文回来后自动恢复

/** 是否有任何需要检查的引用（没有就不必克隆整份存档）。 */
export function hasStoryRefs(state) {
    return (state.chronicles ?? []).some(c => c.storyRef)
        || Object.values(state.contacts ?? {}).some(c => c.meetingSession?.storyRef)
        || Object.values(state.meetings ?? {}).some(m => m?.storyRef);
}

function reconcileMeeting(s, chat, { keepMeeting = false, now = 0 } = {}) {
    if (!s?.active || !s.storyRef) return null;
    const r = locateAnchor(chat, s.storyRef);
    if (r.state === 'ok') {
        if (r.floor !== s.storyRef.floor) { s.storyRef.floor = r.floor; return 'rebound'; }
        return null;
    }
    if (r.state === 'swapped' || keepMeeting) {
        const cur = chat?.[s.storyRef.floor];
        if (cur && !cur.is_user) { s.storyRef = floorAnchor(chat, s.storyRef.floor); return 'rebound'; }
        if (keepMeeting) return null;
    }
    Object.assign(s, {
        active: false, startedAt: null, injectedLines: [], intent: '', storyPending: false, storyRef: null,
        error: '线下模式那一楼正文被删除或改写，已撤回，草稿还在',
        draft: s.draft ?? { anchor: s.anchor ?? 'continue_story', lines: [...(s.injectedLines ?? [])], intent: s.intent ?? '', createdAt: now },
    });
    return 'rolledBack';
}

function reconcileChronicles(chronicles, contacts, chat, { currentChatId } = {}) {
    const out = { invalidated: [], restored: [], moved: 0 };
    for (const ch of chronicles ?? []) {
        if (!ch.storyRef) continue;
        if (isPhoneChronicle(ch, contacts)) continue;
        if (currentChatId != null) {
            const home = chronicleHomeChatId(ch, contacts);
            if (home && home !== currentChatId) continue;
        }
        const r = locateAnchor(chat, ch.storyRef);
        if (r.state === 'ok') {
            if (r.floor !== ch.storyRef.floor) { ch.storyRef.floor = r.floor; out.moved++; }
            if (ch.status === 'invalidated' && ch.invalidReason === STORY_INVALID) { ch.status = 'active'; delete ch.invalidReason; out.restored.push(ch.id); }
        } else if (ch.status === 'active') {
            ch.status = 'invalidated'; ch.invalidReason = STORY_INVALID; out.invalidated.push(ch.id);
        }
    }
    return out;
}

/**
 * 就地对账（state 是可写草稿）。返回 { rolledBack[], invalidated[], restored[], rebound[] }。
 * opts.keepMeeting：正在为开场那一楼重生成 / 切候选 → 进行中的会话不撤回，改为跟着新内容走（rebind）。
 */
export function reconcileStoryRefs(state, chat, { keepMeeting = false, now = 0, currentChatId } = {}) {
    const out = { rolledBack: [], invalidated: [], restored: [], rebound: [] };
    for (const c of Object.values(state.contacts ?? {})) {
        if (currentChatId != null && !isContactHomeChat(c, currentChatId)) continue;
        const kind = reconcileMeeting(c.meetingSession, chat, { keepMeeting, now });
        if (kind === 'rebound') out.rebound.push(c.id);
        else if (kind === 'rolledBack') {
            c.presence = c.meetingSession.prevPresence && c.meetingSession.prevPresence !== 'meeting' ? c.meetingSession.prevPresence : 'online';
            out.rolledBack.push(c.id);
        }
    }
    const chRes = reconcileChronicles(state.chronicles, state.contacts, chat, { currentChatId });
    out.invalidated = chRes.invalidated;
    out.restored = chRes.restored;
    return out;
}

export const touched = r => r.rolledBack.length + r.invalidated.length + r.restored.length + r.rebound.length > 0;

/** 给只读路径（Live近况 / 手机提示词）用的「有效视图」：没引用就原样返回，有就克隆后对账，不落盘。 */
export function effectiveState(state, chat, opts = {}) {
    if (!state || !hasStoryRefs(state)) return state;
    const draft = structuredClone(state);
    reconcileStoryRefs(draft, chat, opts);
    return draft;
}

/**
 * 内核模块：监听删楼 / 切候选 / 编辑 / 切聊天 / 生成结束，把对账结果落盘。
 * 总开关关 = 解绑；重新打开时先对账一次（关着期间用户可能动过正文）。
 */
export function createStoryGuard({ kernel, host, store, getState, clock, bus, isStoryChat = () => true }) {
    const offs = [];
    let rebind = false; // 刚为开场那一楼重生成 / 滑动过：生成结束后让进行中的会话跟到新内容

    async function sweep(opts = {}) {
        const chatId = host.getChatId();
        if (chatId == null || !kernel.isEnabled() || !isStoryChat()) return null;
        try {
            const chat = host.getChat?.() ?? [];
            const read = id => (getState ? getState(id) : store.getChatState(id));
            const state = read(chatId);
            if (!hasStoryRefs(state)) return null;
            const probe = structuredClone(state);
            const now = clock.now();
            const probeRes = reconcileStoryRefs(probe, chat, { ...opts, now, currentChatId: chatId });
            if (!touched(probeRes)) return null;

            const result = { rolledBack: [], invalidated: [], restored: [], rebound: [] };
            if (probeRes.rolledBack.length || probeRes.rebound.length || (probe.chronicles ?? []).length) {
                const needChatMutate = probeRes.rolledBack.length > 0
                    || probeRes.rebound.length > 0
                    || (store.getChatState(chatId).chronicles ?? []).some(c => c.storyRef);
                if (needChatMutate) {
                    await store.mutateChat(s => {
                        s.meetings ??= {};
                        for (const [cid, ms] of Object.entries(s.meetings)) {
                            const c = probe.contacts?.[cid];
                            if (c && !isContactHomeChat(c, chatId)) continue;
                            const kind = reconcileMeeting(ms, chat, { ...opts, now });
                            if (kind === 'rolledBack') result.rolledBack.push(cid);
                            else if (kind === 'rebound') result.rebound.push(cid);
                        }
                        for (const c of Object.values(s.contacts ?? {})) {
                            if (!isContactHomeChat(c, chatId)) continue;
                            const kind = reconcileMeeting(c.meetingSession, chat, { ...opts, now });
                            if (kind === 'rolledBack') {
                                c.presence = c.meetingSession.prevPresence && c.meetingSession.prevPresence !== 'meeting' ? c.meetingSession.prevPresence : 'online';
                                if (!result.rolledBack.includes(c.id)) result.rolledBack.push(c.id);
                            } else if (kind === 'rebound' && !result.rebound.includes(c.id)) {
                                result.rebound.push(c.id);
                            }
                        }
                        if ((s.chronicles ?? []).length) {
                            const chRes = reconcileChronicles(s.chronicles, probe.contacts, chat, { currentChatId: chatId });
                            result.invalidated.push(...chRes.invalidated);
                            result.restored.push(...chRes.restored);
                        }
                    }, chatId);
                }
            }
            if (probeRes.invalidated.length || probeRes.restored.length || (store.getPhoneState().chronicles ?? []).some(c => c.storyRef)) {
                await store.mutatePhone(p => {
                    const chRes = reconcileChronicles(p.chronicles, p.contacts, chat, { currentChatId: chatId });
                    for (const id of chRes.invalidated) if (!result.invalidated.includes(id)) result.invalidated.push(id);
                    for (const id of chRes.restored) if (!result.restored.includes(id)) result.restored.push(id);
                });
            }

            if (touched(result)) {
                bus.emit('story:guard', result);
                if (result.rolledBack.length) for (const contactId of result.rolledBack) bus.emit('meet:failed', { contactId, error: '线下模式那一楼正文被删除或改写，已撤回', rolledBack: true });
                if (result.invalidated.length || result.restored.length) bus.emit('chronicle:changed', { status: 'story-guard' });
            }
            return result;
        } catch (error) { kernel.logger.warn?.('[蓝图Live] 回溯守卫对账失败', error); return null; }
    }

    const on = (name, fn) => { const type = host.eventTypes?.[name]; if (type) offs.push(host.on(type, fn)); };
    return {
        id: 'story-guard',
        sweep,
        /** 由预设桥在 GENERATION_STARTED 时调用（不另挂监听，保持「只有一个 GENERATION_STARTED 监听」）。 */
        noteGenerationStart(type) {
            if (type === 'quiet') return;
            rebind = type === 'regenerate' || type === 'swipe';
        },
        activate() {
            if (offs.length) return;
            on('MESSAGE_DELETED', () => sweep({ keepMeeting: rebind }));
            on('MESSAGE_SWIPED', () => sweep({ keepMeeting: rebind }));
            on('MESSAGE_EDITED', () => sweep());
            on('CHAT_CHANGED', () => { rebind = false; sweep(); });
            const finish = async () => {
                const doRebind = rebind;
                rebind = false;
                if (doRebind) await sweep({ keepMeeting: true });
                else await sweep();
            };
            on('GENERATION_ENDED', finish);
            on('GENERATION_STOPPED', finish);
            sweep(); // 关着期间可能动过正文
        },
        deactivate() { while (offs.length) offs.pop()(); rebind = false; },
        dispose() { while (offs.length) offs.pop()(); },
    };
}
