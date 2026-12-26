// 线下模式（同层）：预览（草稿）-> 用户确认 -> 带进正文 -> 散场回流纪事。对应 架构\02 §四 + P2 跨卡边界（限联系人的 homeChat）。
// 不预设两个人碰面，写什么听用户的。原则：用户把闸（只带用户确认过的几行进 Live近况）；正文生成失败保留草稿与约定；散场只写一条手机纪事，
// 正文内容一律不存副本（下一次手机聊天由 prompt-builder 现读最新楼层的 meow_FM）。
import { LiveError } from './errors.js';
import { createChronicle } from '../memory/agreements.js';
import { floorAnchor } from '../memory/context-reader.js';
import { expandMacros } from '../memory/macros.js';
import { renderTemplate, resolvePrompt } from '../memory/prompts.js';
import { buildMeetTimeAnchorLine } from '../realtime/clocks.js';
import { createDefaultMeetingSession } from '../storage/schema.js';
import { isContactHomeChat, sameStoryChat } from './state-view.js';

export const MEET_MAX_LINES = 5;
export const MEET_LINE_MAX = 260;
export const MEET_INTENT_MAX = 300;

const cleanLines = lines => (Array.isArray(lines) ? lines : []).map(s => String(s ?? '').replace(/\s+/g, ' ').trim());

/** 替用户发进酒馆的那句开场：用后台的开场词条（改过的照改过的来）。先认宏再填「想写什么」。 */
function openingLine(settings, intent, names) {
    const text = resolvePrompt(intent ? 'offline_open_intent' : 'offline_open_continue', settings).text;
    return renderTemplate(expandMacros(text, names), { ...names, intent });
}

export function createMeetFlow({ store, clock, bus, host, kernel, storyNow, getState, weather, offsetMinutes } = {}) {
    let revision = 0;
    bus.on('enabled:changed', () => { revision++; });
    bus.on('chat:switched', () => {
        revision++;
        host.restoreStoryDraft?.();
    });
    const readState = chatId => (getState ? getState(chatId) : store.getChatState(chatId));
    const need = (state, id) => {
        const c = state.contacts[id];
        if (!c) throw new LiveError('unknown', `没有这个联系人：${id}`);
        return c;
    };
    const requireHomeChat = contact => {
        if (contact?.isBrain) throw new LiveError('rejected', '主脑只在手机上聊天');
        const curChatId = host.getChatId?.();
        if (contact?.personaSource === 'phone') throw Object.assign(new LiveError('rejected', `${contact.remark || contact.name}是纯手机好友，请在桌面手机的人生里和 TA 进线下模式`), { reason: 'coming_soon' });
        if (curChatId == null) throw new LiveError('rejected', '当前没有打开的聊天，暂时不能进线下模式');
        if (!isContactHomeChat(contact, host.getHomeChatRef?.() ?? null)) {
            const label = contact.homeChat?.charName ? `「${contact.homeChat.charName}」的聊天` : '另一个聊天';
            throw Object.assign(
                new LiveError('rejected', `${contact.remark || contact.name}来自${label}，请先切回那个聊天再点「线下模式」`),
                { homeChat: contact.homeChat },
            );
        }
        return curChatId;
    };

    /** 默认草稿：同世 / 剧情附属带有效约定与相关近况；平行陪伴只带用户逐条勾选进正文的纪事，不带普通私密约定。 */
    function buildDraft(state, contact, settings) {
        const lines = [];
        if (state.worldMode === 'parallel') {
            const chronicles = state.chronicles.filter(c => c.status === 'active' && c.parallelAllowedInStory && ((c.knowerIds ?? []).includes(contact.id) || c.visibility === 'public'));
            for (const c of chronicles.slice(-MEET_MAX_LINES)) lines.push(c.text);
            return { anchor: 'continue_story', lines: lines.slice(0, MEET_MAX_LINES), intent: '', createdAt: clock.now() };
        }
        for (const a of state.agreements.filter(a => a.withContactId === contact.id && a.state === 'active' && sameStoryChat(a.homeChat ?? contact.homeChat, contact.homeChat))) {
            const extra = [a.whenText, a.whereText].filter(p => p && !a.text.includes(p)).join('，'); // 约定原文里已有的时间 / 地点不再重复补
            lines.push(extra ? `${a.text}（${extra}）` : a.text);
        }
        // 约定变更的纪事和有效约定重复（还会带上旧地点），不进草稿；只带用户手标的 / 其他来源的近况
        const chronicles = state.chronicles.filter(c => c.status === 'active' && (c.knowerIds ?? []).includes(contact.id) && (!c.homeChat || sameStoryChat(c.homeChat, contact.homeChat)) && !['meet_recap', 'agreement_change'].includes(c.source));
        for (const c of chronicles.slice(-2)) lines.push(c.text);
        const anchor = state.worldMode === 'co_world' ? (state.lastMeetAnchor ?? settings.rules.defaultMeetAnchor ?? 'continue_story') : 'continue_story';
        return { anchor, lines: lines.slice(0, MEET_MAX_LINES), intent: '', createdAt: clock.now() };
    }

    return {
        getMeetDraft(contactId) {
            const chatId = host.getChatId?.();
            if (chatId == null) return null;
            const c = readState(chatId).contacts[contactId];
            if (!c || !isContactHomeChat(c, host.getHomeChatRef?.() ?? null)) return null;
            return c.meetingSession?.draft ?? null;
        },

        /** 打开预览：没有草稿就按有效约定生成一份；已有草稿（含失败后保留的）原样返回。 */
        async openMeetPreview(contactId) {
            kernel.guard();
            const settings = await store.getSettings();
            const view = readState();
            const contact = need(view, contactId);
            const chatId = requireHomeChat(contact);
            return store.mutateChat(state => {
                state.meetings ??= {};
                const cur = state.meetings[contactId] ?? (contact.meetingSession ? { ...createDefaultMeetingSession(), ...structuredClone(contact.meetingSession) } : createDefaultMeetingSession());
                if (cur.active && !cur.storyPending) throw new LiveError('busy', '线下模式进行中，先散场再开新的预览');
                if (!cur.draft) cur.draft = buildDraft(view, contact, settings);
                state.meetings[contactId] = cur;
                return structuredClone(cur.draft);
            }, chatId);
        },

        async updateMeetDraft(contactId, patch = {}) {
            kernel.guard();
            const view = readState();
            const contact = need(view, contactId);
            const chatId = requireHomeChat(contact);
            return store.mutateChat(state => {
                state.meetings ??= {};
                const cur = state.meetings[contactId] ?? (contact.meetingSession ? { ...createDefaultMeetingSession(), ...structuredClone(contact.meetingSession) } : createDefaultMeetingSession());
                const draft = cur.draft;
                if (!draft) throw new LiveError('unknown', '还没有线下模式的草稿，先打开预览');
                if (patch.anchor !== undefined) {
                    if (!['continue_story', 'real_now'].includes(patch.anchor)) throw new LiveError('rejected', '不认识的时间锚');
                    draft.anchor = state.worldMode === 'co_world' ? patch.anchor : 'continue_story'; // 只有同世模式可选「按现实此刻」
                }
                if (patch.lines !== undefined) {
                    const lines = cleanLines(patch.lines);
                    if (lines.length > MEET_MAX_LINES) throw new LiveError('rejected', `最多带进 ${MEET_MAX_LINES} 条近况`);
                    if (lines.some(s => s.length > MEET_LINE_MAX)) throw new LiveError('rejected', `每条近况不超过 ${MEET_LINE_MAX} 字`);
                    draft.lines = lines;
                }
                if (patch.intent !== undefined) {
                    const intent = String(patch.intent ?? '').trim();
                    if (intent.length > MEET_INTENT_MAX) throw new LiveError('rejected', `「这段想写什么」不超过 ${MEET_INTENT_MAX} 字`);
                    draft.intent = intent;
                }
                state.meetings[contactId] = cur;
                return structuredClone(draft);
            }, chatId);
        },

        /**
         * 确认进入：先把会话和用户确认的几行落盘（Live近况 桥在 GENERATION_STARTED 读到它），再让正文续写一轮。
         * 失败（中止 / 报错 / 没产生新楼）：撤销会话，保留草稿与约定，派发 meet:failed 并抛错，用户可重试或回手机。
         */
        async confirmMeet(contactId, { storyTurn = true } = {}) {
            kernel.guard();
            const version = revision;
            const home = host.getHomeChatRef?.();
            const rows = host.getChat?.();
            const length = rows?.length;
            const last = rows?.at(-1);
            const anchorBefore = JSON.stringify(floorAnchor(rows ?? [], (length ?? 0) - 1));
            let switched = false;
            const validate = () => {
                if (switched || !kernel.isEnabled() || version !== revision || !sameStoryChat(home, host.getHomeChatRef?.())
                    || rows !== host.getChat?.() || rows?.length !== length || rows?.at(-1) !== last
                    || JSON.stringify(floorAnchor(rows ?? [], (length ?? 0) - 1)) !== anchorBefore) {
                    throw new LiveError('rejected', '等待期间正文已变化');
                }
            };
            const now = clock.now();
            const settings = await store.getSettings();
            const view = readState();
            const contact = need(view, contactId);
            const chatId = requireHomeChat(contact);
            let wxSummary = '';
            const curDraftAnchor = view.worldMode === 'co_world' ? (contact.meetingSession?.draft?.anchor ?? 'continue_story') : 'continue_story';
            if (view.worldMode === 'co_world' && curDraftAnchor === 'real_now' && weather) {
                try {
                    const wx = await weather.getDualWeather({ contact, storyOnly: true });
                    wxSummary = wx?.summary ?? '';
                } catch { wxSummary = ''; }
            }
            validate();
            const offSwitch = host.on?.(host.eventTypes?.CHAT_CHANGED, () => { switched = true; });
            try {
                const info = await store.mutateChat(state => {
                    validate();
                    state.meetings ??= {};
                    const s = state.meetings[contactId] ?? (contact.meetingSession ? { ...createDefaultMeetingSession(), ...structuredClone(contact.meetingSession) } : createDefaultMeetingSession());
                    if (s.active) throw new LiveError('busy', '已经在线下模式里了');
                    const lines = cleanLines(s.draft?.lines).filter(Boolean);
                    if (!s.draft) throw new LiveError('unknown', '还没有线下模式的草稿，先打开预览');
                    const intent = String(s.draft.intent ?? '').trim();
                    const anchor = state.worldMode === 'co_world' ? s.draft.anchor : 'continue_story';
                    const timeAnchorLine = buildMeetTimeAnchorLine({
                        worldMode: state.worldMode,
                        anchor,
                        lastMeetAt: s.lastMeet?.at ?? null,
                        now,
                        offsetMinutes,
                        weatherSummary: wxSummary,
                    });
                    const prevPresence = contact.presence === 'meeting' ? (s.prevPresence || 'online') : contact.presence;
                    Object.assign(s, { active: true, startedAt: now, anchor, timeAnchorLine, injectedLines: lines, intent, storyPending: true, error: '', prevPresence });
                    if (state.worldMode === 'co_world') state.lastMeetAnchor = anchor;
                    state.meetings[contactId] = s;
                    if (state.contacts?.[contactId]) {
                        state.contacts[contactId].meetingSession = structuredClone(s);
                        state.contacts[contactId].presence = 'meeting';
                    }
                    return { anchor, timeAnchorLine, lines, intent, name: contact.remark || contact.name };
                }, chatId);
                bus.emit('meet:requesting', { contactId, ...info });
                let turn = null;
                try {
                    validate();
                    if (storyTurn && host.requestStoryTurn) turn = await host.requestStoryTurn({ validate, contactId, ...info, guide: openingLine(settings, info.intent, { charName: contact.name, userName: host.getUserName?.() || '用户' }) });
                } catch (cause) {
                    // 引导句由宿主负责撤回（只删本次写入的那一条，没有新 AI 楼才删）；这里只回滚会话并告诉用户
                    const retracted = cause?.guideRetracted === true;
                    const reason = cause?.message || '正文没有写成';
                    const message = retracted ? '没写进正文，已撤回引导句' : cause?.guideRetracted === false ? `没写进正文：${reason}。引导句还留在正文里，可手动删` : `没写进正文：${reason}`;
                    const rollback = () => store.mutateChat(state => {
                        state.meetings ??= {};
                        const s = state.meetings[contactId];
                        if (!s || s.startedAt !== now || !s.storyPending) return;
                        state.lastMeetAnchor = view.lastMeetAnchor;
                        Object.assign(s, { active: false, startedAt: null, timeAnchorLine: '', injectedLines: [], intent: '', storyPending: false, storyRef: null, error: message });
                        if (state.contacts?.[contactId]) {
                            Object.assign(state.contacts[contactId].meetingSession, { active: false, startedAt: null, timeAnchorLine: '', injectedLines: [], intent: '', storyPending: false, storyRef: null, error: message });
                            state.contacts[contactId].presence = state.contacts[contactId].meetingSession.prevPresence || 'online';
                        }
                    }, chatId);
                    if (sameStoryChat(home, host.getHomeChatRef?.())) await rollback().catch(() => {});
                    else {
                        const off = host.on?.(host.eventTypes?.CHAT_CHANGED, () => {
                            if (!sameStoryChat(home, host.getHomeChatRef?.())) return;
                            void rollback().then(() => off?.(), () => {});
                        });
                    }
                    bus.emit('meet:failed', { contactId, ...info, error: message, reason, retracted });
                    throw new LiveError('rejected', `${message}。约定和草稿已保留。`, { cause });
                }
                const chat = host.getChat?.() ?? [];
                let floor = Number.isInteger(turn?.floor) ? turn.floor : chat.length - 1;
                while (floor > 0 && chat[floor]?.is_user) floor--; // 锚在落下的 AI 楼上，不是引导句那条用户楼
                const storyRef = chat[floor] && !chat[floor].is_user ? floorAnchor(chat, floor) : null;
                await store.mutateChat(state => {
                    state.meetings ??= {};
                    if (state.meetings[contactId]) {
                        state.meetings[contactId].storyPending = false;
                        state.meetings[contactId].draft = null;
                        state.meetings[contactId].storyRef = storyRef;
                    }
                    if (state.contacts?.[contactId]) {
                        state.contacts[contactId].meetingSession.storyPending = false;
                        state.contacts[contactId].meetingSession.draft = null;
                        state.contacts[contactId].meetingSession.storyRef = storyRef;
                    }
                }, chatId);
                bus.emit('meet:started', { contactId, ...info });
                return info;
            } finally { offSwitch?.(); }
        },

        /** 散场：切回在线、写一条手机纪事（只存手机侧事实 + 当时正文时间，不抄正文）。 */
        async partMeet(contactId) {
            kernel.guard();
            const now = clock.now();
            const view = readState();
            const contact = need(view, contactId);
            const chatId = requireHomeChat(contact);
            const story = storyNow();
            const out = await store.mutateChat(state => {
                state.meetings ??= {};
                const s = state.meetings[contactId] ?? (contact.meetingSession?.active ? { ...createDefaultMeetingSession(), ...structuredClone(contact.meetingSession) } : null);
                if (!s?.active) throw new LiveError('busy', '现在没有在线下模式里');
                const lines = [...(s.injectedLines ?? [])];
                const name = contact.remark || contact.name;
                const storyTime = state.worldMode === 'story_attached' ? story.time : '';
                const text = [`和${name}有关的一段剧情告一段落，回到手机。`,
                    lines.length ? `带进正文的近况：${lines.join('；')}` : ''].filter(Boolean).join('\n');
                const chr = createChronicle({ now, text, contactId, source: 'meet_recap', storyTime, storyRef: s.storyRef ? structuredClone(s.storyRef) : null, homeChatId: chatId, homeChat: contact.homeChat });
                s.lastMeet = { at: now, anchor: s.anchor, lines, ...(storyTime ? { storyTime } : {}) };
                Object.assign(s, { active: false, startedAt: null, timeAnchorLine: '', injectedLines: [], intent: '', storyPending: false, storyRef: null, error: '' });
                state.meetings[contactId] = s;
                if (state.contacts?.[contactId]) {
                    state.contacts[contactId].meetingSession = structuredClone(s);
                    state.contacts[contactId].presence = s.prevPresence && s.prevPresence !== 'meeting' ? s.prevPresence : 'online';
                }
                return { chr, lines, storyTime };
            }, chatId);
            await store.mutatePhone(p => { p.chronicles.push(out.chr); });
            bus.emit('chronicle:changed', { chronicleId: out.chr.id, status: 'active' });
            bus.emit('meet:ended', { contactId, chronicleId: out.chr.id, lines: out.lines, storyTime: out.storyTime });
            return { chronicleId: out.chr.id, lines: out.lines, storyTime: out.storyTime };
        },

        /** 重开页面：还停在「等正文」的会话没有活着的请求，统一撤销，保留草稿。 */
        async recoverStale() {
            host.restoreStoryDraft?.();
            const chatId = host.getChatId();
            if (chatId == null) return 0;
            let n = 0;
            await store.mutateChat(state => {
                for (const s of Object.values(state.meetings ?? {})) {
                    if (s?.storyPending) {
                        Object.assign(s, { active: false, startedAt: null, injectedLines: [], intent: '', storyPending: false, storyRef: null, error: '上次没等到正文，已撤销，草稿还在' });
                        n++;
                    }
                }
                for (const c of Object.values(state.contacts ?? {})) {
                    const s = c.meetingSession;
                    if (s?.storyPending) {
                        Object.assign(s, { active: false, startedAt: null, injectedLines: [], intent: '', storyPending: false, storyRef: null, error: '上次没等到正文，已撤销，草稿还在' });
                        c.presence = s.prevPresence || 'online';
                        n++;
                    }
                }
            }, chatId);
            return n;
        },
    };
}
