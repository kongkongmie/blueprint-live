// 单聊 / 见面共享控制器（纯逻辑，无 DOM）：把内核 api 整理成「视图模型」，并把界面动作翻成 api 调用。
// 版式包只管把视图模型画出来、把点击转成 controller.act(op, arg)；换版式包这里一行不改。
// 业务全在这里：待发送草稿（queue/removeDraft/commit）、消息上屏、对方输入中、约定候选、戳一戳、失败重试、见面通道与散场。
import { importedStoryCard } from '../memory/story-media.js';
import { canQuote, quoteText } from '../memory/message-format.js';
import { resolveContactWorld } from '../core/contact-world.js';
import { buildContactsView } from './contacts-view.js';
import { buildListView } from './list-view.js';
import { buildPromptPreview } from './prompt-preview.js';
import { buildSettingsView } from './settings-view.js';

export { buildContactsView, buildListView, buildSettingsView };

export const STATUS_TEXT = { online: '在线', busy: '忙线', asleep: '可能睡了', meeting: 'TA 就在你身边' };
/** 引用上写谁说的；撤回的那条自己会说清楚。 */
const speakerOf = (msg, contact) => !msg || msg.kind === 'retracted' ? '' : msg.from === 'me' ? '我' : msg.speaker || contact?.remark || contact?.name || '';
const SEPARATOR_GAP_MS = 20 * 60_000;

/** 把消息整理成「分隔线 + 气泡」序列；同一个人连续的气泡标 continued（已发、已归档与待发送草稿不粘连）。 */
export function groupMessages(messages) {
    const items = [];
    let prev = null;
    let lastStory = null;
    for (const m of messages) {
        if (m.kind === 'retracted' && !m.retracted) continue;
        if (prev?.archived && !m.archived) {
            items.push({ type: 'archive_sep', label: '以上为已归档历史（只读）' });
        }
        const gap = prev ? m.createdAt - prev.createdAt : Infinity;
        const storyChanged = m.storyTime && m.storyTime !== lastStory;
        if (!prev || gap > SEPARATOR_GAP_MS || storyChanged) {
            items.push({ type: 'sep', label: m.storyTime || m.displayTime || '' });
        }
        const sameLane = !!prev && (prev.deliveryState === 'draft') === (m.deliveryState === 'draft') && !!prev.archived === !!m.archived;
        items.push({ type: 'msg', msg: m, mine: m.from === 'me', continued: sameLane && !['system_note', 'retracted'].includes(prev.kind) && prev.from === m.from && !(items.at(-1)?.type === 'sep') });
        prev = m;
        lastStory = m.storyTime ?? lastStory;
    }
    return items;
}

/** 约定一行描述：改期的带上被划掉的旧文本。 */
export function describeAgreement(a) {
    const changes = (a.history ?? []).filter(h => h.reason === 'rescheduled');
    const meta = [a.whenText, a.whereText].filter(Boolean).join(' · ');
    const extra = [a.whenText, a.whereText].filter(p => p && !a.text.includes(p)).join(' · '); // 约定原文里没写的时间 / 地点，预览弹层才补一行
    return { id: a.id, text: a.text, meta, extra, was: changes.length ? changes[changes.length - 1].text : '', state: a.state, rescheduled: changes.length > 0 };
}

export function createChatController(data, contactId, { onChange = () => {} } = {}) {
    const scope = data.scope();
    const openedContext = data.context?.get?.();
    const paymentContext = { lifeId: openedContext?.lifeId ?? null, saveId: data.getContact(contactId)?.homeChat?.chatId ?? null };
    const optimistic = new Map(); // msgId -> 刚排队、还没落盘的用户消息
    const loadedShards = new Map(); // seq -> 只读按需加载的归档消息列表
    const ui = { draft: '', typing: false, error: null, sending: false, meetBusy: false, meetError: '', archiveLoading: false, archiveError: '', tokenTipDismissed: false };
    let quoteId = '';
    const mine = payload => payload?.threadId === contactId;
    const touch = why => onChange(why);

    scope.on('message:queued', p => { if (mine(p)) { optimistic.set(p.message.id, p.message); touch('queued'); } });
    scope.on('message:added', p => { if (mine(p)) { optimistic.delete(p.msgId); touch('added'); } });
    scope.on('message:updated', p => { if (mine(p)) touch('updated'); });
    scope.on('message:typing', p => { if (mine(p)) { ui.typing = !!p.typing; touch('typing'); } });
    scope.on('draft:changed', p => { if (mine(p)) touch('draft'); });
    scope.on('archive:created', p => {
        if (!mine(p)) return;
        if (loadedShards.size) loadedShards.clear();
        ui.archiveError = '';
        touch('archived');
    });
    scope.on('turn:debouncing', p => { if (mine(p)) touch('debouncing'); });
    scope.on('turn:status', p => {
        if (!mine(p)) return;
        ui.error = p.status === 'failed' ? (p.error ?? { kind: 'unknown', message: '发送失败' }) : null;
        if (p.status === 'failed') optimistic.clear();
        touch('turn');
    });
    for (const name of [
        'agreement:changed', 'chronicle:changed', 'meet:requesting', 'meet:started', 'meet:ended',
        'meet:failed', 'enabled:changed', 'floor:changed', 'contact:changed', 'realtime:tick', 'world:changed', 'weather:changed', 'summary:created', 'prompt:changed', 'stickers:changed', 'profile-deck:changed',
    ]) scope.on(name, () => touch(name));

    function messages() {
        const archivedMsgs = [];
        const archivedSeen = new Set();
        for (const seq of [...loadedShards.keys()].sort((a, b) => a - b)) {
            for (const m of loadedShards.get(seq) ?? []) {
                if (m && !archivedSeen.has(m.id)) {
                    archivedSeen.add(m.id);
                    archivedMsgs.push({ ...m, archived: true });
                }
            }
        }
        const stored = data.getMessages(contactId).filter(m => !archivedSeen.has(m.id));
        const have = new Set(stored.map(m => m.id));
        const extra = [...optimistic.values()].filter(m => !have.has(m.id) && !archivedSeen.has(m.id));
        const drafts = (data.getDrafts?.(contactId) ?? []).map(d => ({
            ...d,
            from: 'me',
            deliveryState: 'draft',
            displayTime: '待发送',
        }));
        // 早先收进来的正文消息只存了文字，在这里补成卡片。
        const all = [...archivedMsgs, ...stored, ...extra, ...drafts].map(m => {
            return importedStoryCard(m, m.from === 'me' ? '你' : `「${m.speaker || data.getContact(contactId)?.name || '对方'}」`);
        });
        if (typeof data.resolveSticker !== 'function') return all;
        return all.map(m => {
            if (m?.kind !== 'sticker') return m;
            const resolved = data.resolveSticker(m, contactId);
            return {
                ...m,
                resolvedSticker: resolved ?? { stickerId: m.stickerId ?? '', packId: '', name: m.sticker ?? '', category: '', src: '', missing: true },
            };
        });
    }

    function view() {
        const contact = data.getContact(contactId);
        const enabled = data.isEnabled();
        const all = messages();
        const queued = all.filter(m => m.from === 'me' && m.deliveryState === 'pending');
        const failed = all.filter(m => m.from === 'me' && m.deliveryState === 'failed');
        const rawDrafts = data.getDrafts?.(contactId) ?? [];
        const agreements = data.getAgreements(contactId);
        const active = agreements.filter(a => a.state === 'active').map(describeAgreement);
        const session = contact?.meetingSession ?? {};
        const draft = session.draft ?? null;
        const transport = data.getTransportStatus();
        const world = data.getWorldState();
        const phone = data.getPhoneState?.() ?? {};
        const hasHomeApi = typeof data.getCurrentHomeChat === 'function';
        const curChatId = hasHomeApi ? (data.getCurrentHomeChat()?.chatId ?? null) : null;
        const cw = contact
            ? (hasHomeApi || contact.personaSource === 'phone'
                ? resolveContactWorld(contact, world, curChatId, phone)
                : { worldMode: world.worldMode, routineEnabled: !!world.routineEnabled, inHome: data.isContactInCurrentChat?.(contactId) ?? true, phoneOnly: false })
            : { worldMode: world.worldMode, routineEnabled: !!world.routineEnabled, inHome: true, phoneOnly: false };
        const worldMode = cw.worldMode;
        const inCurrentChat = cw.phoneOnly ? false : (data.isContactInCurrentChat?.(contactId) ?? true);
        const settings = data.getSettings();
        const isRealistic = settings.rules?.replyCadence === 'realistic';
        const isQuietPresence = isRealistic && (contact?.presence === 'busy' || contact?.presence === 'asleep');
        const channel = cw.phoneOnly ? 'offline' : 'story';
        const unavailableReason = cw.phoneOnly
            ? 'coming_soon'
            : (!inCurrentChat ? (hasHomeApi && curChatId == null ? 'no_chat' : 'wrong_chat') : '');
        const actionLabel = cw.phoneOnly
            ? '线下见面'
            : (session.active && !session.storyPending ? '散场' : (session.storyPending ? '写入中…' : '去见面'));
        const searchStatus = data.getSearchStatus?.() ?? null;
        const canSearch = data.canContactSearch?.(contactId) ?? false;
        const contactAllowsWeb = contact?.allowWebShare !== false && contactId !== 'brain';
        const recordable = new Set(enabled && inCurrentChat ? (data.getRecordableChronicles?.() ?? []).map(c => c.id) : []);
        const needsSearchConsent = !!(enabled && contact && searchStatus?.enabled && !searchStatus?.consent && searchStatus?.available && contactAllowsWeb);
        const allShards = data.getArchiveShards?.(contactId) ?? [];
        const unloadedShards = allShards.filter(s => !loadedShards.has(s.seq));
        const nextShard = unloadedShards.at(-1) ?? null;
        const remainingArchiveCount = unloadedShards.reduce((n, s) => n + (Number(s?.count) || 0), 0);
        let tokenGuide = null;
        if (enabled && contact && !ui.tokenTipDismissed && settings?.rules?.promptProfile) {
            try {
                const pv = buildPromptPreview(data, contactId);
                if (pv?.aboveSoftLimit) {
                    tokenGuide = {
                        heavy: true,
                        level: pv.tokenAdvice?.level || 'heavy',
                        bodyTokens: pv.bodyTokens,
                        softLimit: pv.softLimit,
                        primaryAction: pv.tokenAdvice?.suggestions?.[0]?.action || 'deck',
                        summary: pv.tokenAdvice?.summary || '',
                    };
                }
            } catch { tokenGuide = null; }
        }
        const fs = data.floor?.status?.();
        const floor = fs?.gated && (fs.threadIds?.includes(contactId) ?? fs.contactId === contactId)
            ? { ...fs, round: fs.readOnly || fs.generating ? null : data.floor.view({ threadId: contactId })?.lastRound ?? null } : null;
        const byId = new Map(all.map(m => [m.id, m]));
        // 同层：引用只认当前路径。没显示出来的那条可能只是被隐藏，再问一次内核。
        const unseen = floor ? all.filter(m => m.quoteId && !byId.has(m.quoteId)).map(m => m.quoteId) : [];
        const elsewhere = unseen.length ? data.floor.quotes?.(contactId, unseen) ?? {} : {};
        const items = groupMessages(all).map(item => {
            const msg = item.msg;
            if (!msg) return item;
            if (msg.kind === 'retracted') {
                const shown = !msg.archived && data.isRetractionPending?.(contactId, msg.id);
                if (shown) return { ...item, retracting: true, msg: { ...msg, kind: 'text', text: msg.retracted.text, retracted: undefined } };
                const { by, at, seenByUser } = msg.retracted;
                return { ...item, msg: { id: msg.id, kind: 'retracted', from: msg.from, archived: msg.archived, retracted: { by, at, seenByUser } } };
            }
            const quoted = byId.get(msg.quoteId);
            const quote = quoteText(quoted) || elsewhere[msg.quoteId] || '';
            return { ...item, quote, ...(quote && { quoteFrom: speakerOf(quoted, contact) }), ...(floor && msg.quoteId && !quote && { quoteGone: true }) };
        });
        return {
            enabled, contact, contactId,
            worldMode,
            isParallel: worldMode === 'parallel',
            phoneOnly: !!cw.phoneOnly,
            isQuietPresence,
            costWarning: !!transport.costWarning,
            inCurrentChat,
            homeChat: cw.phoneOnly ? null : (contact?.homeChat ?? null),
            status: contact ? { key: contact.presence, text: data.mail?.trip?.(contact.id) && contact.presence !== 'meeting' ? '出门在外' : STATUS_TEXT[contact.presence] ?? '在线' } : null,
            transport,
            tokenGuide,
            items,
            quote: quoteText(byId.get(quoteId)),
            quoteFrom: speakerOf(byId.get(quoteId), contact),
            empty: all.length === 0,
            pin: active[0] ?? null,
            activeAgreements: active,
            candidates: agreements.filter(a => a.state === 'candidate').map(describeAgreement),
            ledger: agreements.filter(a => !['candidate', 'ignored'].includes(a.state)).map(a => ({ ...describeAgreement(a), history: (a.history ?? []).map(h => ({ text: h.text, reason: h.reason })) })),
            chronicles: data.getChronicles()
                .filter(c => (c.knowerIds ?? []).includes(contactId) || c.visibility === 'public')
                .map(c => ({
                    id: c.id,
                    text: c.text,
                    status: c.status,
                    source: c.source,
                    storyTime: c.storyTime ?? '',
                    parallelAllowedInStory: !!c.parallelAllowedInStory,
                    // P3：在正文里的位置 —— 'summarized' 已进喵喵大总结 / 'recorded' 已记入剧情 / 'recordable' 可记入 / '' 不可记入
                    storyState: c.summarizedInMega?.done ? 'summarized' : c.storyRecord ? 'recorded' : recordable.has(c.id) ? 'recordable' : '',
                })),
            recordableCount: data.getChronicles().filter(c => recordable.has(c.id) && ((c.knowerIds ?? []).includes(contactId) || c.visibility === 'public')).length,
            waiting: queued.length,
            failed: failed.length,
            drafts: rawDrafts,
            draftCount: rawDrafts.length,
            canCommit: enabled && !!contact && (rawDrafts.length > 0 || !!ui.draft.trim()),
            typing: ui.typing,
            error: ui.error,
            draftText: ui.draft,
            floor,
            canSend: enabled && !!contact && !(floor?.readOnly),
            stickers: data.listStickers(),
            stickerPacks: data.listStickerPacks?.(contactId) ?? [],
            searchStatus,
            canSearch,
            needsSearchConsent,
            archive: {
                totalShards: allShards.length,
                loadedShards: loadedShards.size,
                hasMore: !!nextShard,
                nextSeq: nextShard?.seq ?? null,
                remainingCount: remainingArchiveCount,
                loading: ui.archiveLoading,
                error: ui.archiveError,
            },
            meeting: {
                active: !!session.active, pending: !!session.storyPending, lines: [...(session.injectedLines ?? [])], anchor: session.anchor ?? 'continue_story',
                error: session.error || ui.meetError, hasDraft: !!draft, draft: draft ? { anchor: draft.anchor, lines: [...draft.lines] } : null,
                lastMeet: session.lastMeet ?? null,
                channel,
                canOpen: !cw.phoneOnly && inCurrentChat,
                unavailableReason,
                actionLabel,
            },
        };
    }

    async function guarded(fn) {
        try { return { ok: true, value: await fn() }; } catch (error) { return { ok: false, error }; }
    }

    function menu(msgId) {
        const msg = messages().find(m => m.id === msgId);
        if (!msg || msg.archived || !data.isEnabled()) return {};
        return {
            quote: canQuote(msg),
            retract: !!data.canRetractMessage?.(msg),
            record: typeof data.markMessagesForStory === 'function' && data.isContactInCurrentChat?.(contactId)
                && data.getContact(contactId)?.personaSource !== 'phone'
                && msg.deliveryState === 'sent' && (canQuote(msg) || msg.kind === 'retracted'),
        };
    }

    const actions = {
        menu,
        setQuote(msgId) {
            if (msgId && !menu(msgId).quote) return;
            quoteId = msgId || '';
            touch('quote');
        },
        retract: msgId => guarded(() => data.retractMessage(contactId, msgId)),
        seeRetraction: msgId => data.seeRetractingMessage?.(contactId, msgId),
        retractionText(msgId) {
            const msg = messages().find(m => m.id === msgId);
            if (msg?.kind !== 'retracted' || data.isRetractionPending?.(contactId, msgId)) return '';
            return msg.from === 'me' || msg.retracted?.seenByUser ? msg.retracted?.text ?? '' : '';
        },
        recordMessage: msgId => guarded(() => data.markMessagesForStory(contactId, [msgId])),
        setDraft: text => { ui.draft = String(text ?? ''); },
        async queue(text) {
            const body = String(text ?? ui.draft).trim();
            if (!body) return { ok: false, error: new Error('消息不能为空') };
            ui.draft = '';
            ui.error = null;
            const quoted = quoteId;
            const r = await guarded(() => data.queueDraft(contactId, { text: body, ...(quoted ? { quoteId: quoted } : {}) }));
            if (!r.ok) ui.draft = body;
            else if (quoted && quoteId === quoted) actions.setQuote('');
            return r;
        },
        async queueSticker(ref) {
            ui.error = null;
            const payload = ref && typeof ref === 'object'
                ? ref
                : (String(ref ?? '').includes('/') ? { stickerId: String(ref) } : { sticker: String(ref ?? '') });
            return guarded(() => data.queueDraft(contactId, payload));
        },
        removeDraft: draftId => guarded(() => data.removeDraft(contactId, draftId)),
        async commit(text) {
            const extra = text !== undefined ? String(text) : ui.draft;
            const hadExtra = !!extra.trim();
            if (hadExtra) ui.draft = '';
            ui.error = null;
            const quoted = quoteId;
            const r = await guarded(() => data.commitDrafts(contactId, { text: extra, ...(quoted ? { quoteId: quoted } : {}) }));
            if (!r.ok && hadExtra) ui.draft = extra;
            else if (r.ok && hadExtra && quoted && quoteId === quoted) actions.setQuote('');
            if (r.ok && r.value?.floor && !r.value.deferred) {
                const finished = await guarded(() => r.value.done);
                return { ...finished, draftsSaved: true };
            }
            return r;
        },
        confirmFloorSend: confirmation => guarded(async () => {
            const result = await data.commitDrafts(contactId, { confirmLargePrompt: true, confirmation });
            return result.done;
        }),
        async send(text) {
            const body = String(text ?? ui.draft).trim();
            if (!body) return { ok: false, error: new Error('消息不能为空') };
            ui.draft = '';
            ui.error = null;
            const r = await guarded(() => data.sendMessage(contactId, { text: body }));
            if (!r.ok) ui.draft = body;
            return r;
        },
        async sticker(name) { ui.error = null; return guarded(() => data.sendMessage(contactId, { sticker: name })); },
        sendNow: () => guarded(() => data.sendNow(contactId)),
        poke: () => guarded(() => data.pokeContact(contactId)),
        retry: msgId => guarded(() => data.retryMessage(contactId, msgId)),
        accept: id => guarded(() => data.confirmAgreement(id)),
        ignore: id => guarded(() => data.ignoreAgreement(id)),
        fulfill: id => guarded(() => data.updateAgreementState(id, 'fulfilled')),
        editAgreement: (id, text) => guarded(() => data.editAgreement(id, text)),
        settle: (messageId, action) => guarded(() => {
            const current = data.context?.get?.();
            if (openedContext && (current?.type !== openedContext.type || current?.lifeId !== openedContext.lifeId || current?.chatId !== openedContext.chatId)) throw new Error('存档已切换，请重新打开会话');
            return view().floor ? data.floor.settlePayment({ threadId: contactId, messageId, action })
                : data.settlePayment({ threadId: contactId, messageId, action, expected: paymentContext });
        }),
        cancelAgreement: id => guarded(() => data.updateAgreementState(id, 'cancelled')),
        toggleChronicleForStory: (chronicleId, allowed) => guarded(() => data.toggleChronicleForStory(chronicleId, allowed)),
        recordToStory: ids => guarded(() => data.recordToStory(ids)),
        read: () => guarded(() => data.markThreadRead(contactId)),
        floorLatest: () => guarded(async () => data.floor.focus(null)),
        floorRound: (op, replyId) => guarded(async () => {
            const round = data.floor.view({ threadId: contactId })?.lastRound;
            if (!round) throw new Error('这一楼还没有手机回复');
            if (op === 'select') return data.floor.selectReply({ threadId: contactId, roundId: round.roundId, replyId });
            return data.floor.regenerate({ threadId: contactId, roundId: round.roundId });
        }),
        async loadMore() {
            if (ui.archiveLoading) return { ok: false, error: new Error('正在读取更早记录') };
            if (typeof data.loadArchiveShard !== 'function') return { ok: false, error: new Error('当前环境不支持读取归档') };
            const allShards = data.getArchiveShards?.(contactId) ?? [];
            const next = allShards.filter(s => !loadedShards.has(s.seq)).at(-1);
            if (!next) return { ok: true, value: null };
            ui.archiveLoading = true;
            ui.archiveError = '';
            touch('archive-loading');
            const r = await guarded(() => data.loadArchiveShard(contactId, next.seq));
            ui.archiveLoading = false;
            if (!r.ok) {
                ui.archiveError = r.error?.message ?? '读取更早消息失败';
                touch('archive-error');
                return r;
            }
            loadedShards.set(next.seq, r.value?.messages ?? []);
            touch('archive-loaded');
            return r;
        },
        // —— 见面
        async openMeet() { ui.meetError = ''; return guarded(() => data.openMeetPreview(contactId)); },
        setAnchor: anchor => guarded(() => data.updateMeetDraft(contactId, { anchor })),
        setLines: lines => guarded(() => data.updateMeetDraft(contactId, { lines })),
        async setLine(index, text) {
            const lines = [...(data.getMeetDraft(contactId)?.lines ?? [])];
            lines[index] = String(text ?? '');
            return guarded(() => data.updateMeetDraft(contactId, { lines }));
        },
        async removeLine(index) {
            const lines = [...(data.getMeetDraft(contactId)?.lines ?? [])];
            lines.splice(index, 1);
            return guarded(() => data.updateMeetDraft(contactId, { lines }));
        },
        async addLine(text = '') {
            const lines = [...(data.getMeetDraft(contactId)?.lines ?? []), text];
            return guarded(() => data.updateMeetDraft(contactId, { lines }));
        },
        async confirmMeet() {
            ui.meetBusy = true; ui.meetError = ''; touch('meet-busy');
            const r = await guarded(() => data.confirmMeet(contactId));
            ui.meetBusy = false;
            if (!r.ok) ui.meetError = r.error?.message ?? '见面没成';
            touch('meet-done');
            return r;
        },
        part: () => guarded(() => data.partMeet(contactId)),
        dismissTokenTip() { ui.tokenTipDismissed = true; touch('token-tip'); return { ok: true }; },
    };

    return {
        view, act: (op, ...args) => { if (!Object.hasOwn(actions, op)) throw new TypeError(`未知动作：${op}`); return actions[op](...args); },
        get meetBusy() { return ui.meetBusy; },
        dispose() { scope.dispose(); optimistic.clear(); loadedShards.clear(); },
    };
}
