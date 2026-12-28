import { nameBook, shownMessage, shownName, shownRecord } from '../../core/names.js';
import { quoteText } from '../../memory/message-format.js';
import { resolveContactWorld } from '../../core/contact-world.js';
import { buildPromptPreview } from '../prompt-preview.js';
import { groupMessages, splitDrafts } from './message-list.js';

export const STATUS_TEXT = { online: '在线', busy: '忙线', asleep: '可能睡了', meeting: '线下模式中' };
/** 引用上写谁说的；撤回的那条自己会说清楚。 */
const speakerOf = (msg, contact, book, net) => !msg || msg.kind === 'retracted' ? '' : msg.from === 'me' ? contact?.kind === 'group' && net || '我' : msg.speaker ? book.of(msg.speaker, msg.from) : shownName(contact);

/** 约定一行描述：改期的带上被划掉的旧文本。 */
export function describeAgreement(a) {
    const changes = (a.history ?? []).filter(h => h.reason === 'rescheduled');
    const meta = [a.whenText, a.whereText].filter(Boolean).join(' · ');
    const extra = [a.whenText, a.whereText].filter(p => p && !a.text.includes(p)).join(' · '); // 约定原文里没写的时间 / 地点，预览弹层才补一行
    return { id: a.id, text: a.text, meta, extra, was: changes.length ? changes[changes.length - 1].text : '', state: a.state, rescheduled: changes.length > 0 };
}

export function buildChatView(context) {
    const { data, contactId, loadedShards, ui, messages } = context;
    const contact = data.getContact(contactId);
    const book = nameBook(data.getContacts?.());
    const net = data.getUserProfile?.()?.netName;
    const enabled = data.isEnabled();
    const all = messages();
    const queued = all.filter(m => m.from === 'me' && m.deliveryState === 'pending');
    const failed = all.filter(m => m.from === 'me' && m.deliveryState === 'failed');
    const rawDrafts = splitDrafts(data, contactId).waiting;
    const agreements = data.getAgreements(contactId);
    const active = agreements.filter(a => a.state === 'active').map(describeAgreement);
    const session = contact?.meetingSession ?? {};
    const draft = session.draft ?? null;
    const transport = data.getTransportStatus();
    const world = data.getWorldState();
    const phone = data.getPhoneState?.() ?? {};
    const hasHomeApi = typeof data.getCurrentHomeChat === 'function';
    const curChatId = hasHomeApi ? (data.getCurrentHomeChat() ?? null) : null;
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
        ? '线下模式'
        : (session.active && !session.storyPending ? '散场' : (session.storyPending ? '写入中…' : '线下模式'));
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
            if (shown) return { ...item, retracting: true, msg: { ...shownMessage(msg, book), kind: 'text', text: msg.retracted.text, retracted: undefined } };
            const { by, at, seenByUser } = msg.retracted;
            return { ...item, msg: { id: msg.id, kind: 'retracted', from: msg.from, archived: msg.archived, retracted: { by, at, seenByUser } } };
        }
        const quoted = byId.get(msg.quoteId);
        const quote = quoteText(quoted) || elsewhere[msg.quoteId] || '';
        return { ...item, msg: shownMessage(msg, book), quote, ...(quote && { quoteFrom: speakerOf(quoted, contact, book, net) }), ...(floor && msg.quoteId && !quote && { quoteGone: true }) };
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
        status: contact ? { key: contact.presence, text: data.mail?.trip?.(contact.id) && contact.presence !== 'meeting' ? '出门在外' : STATUS_TEXT[contact.presence] ?? '在线', mood: contact.own?.mood?.text ?? '' } : null,
        transport,
        tokenGuide,
        items,
        quote: quoteText(byId.get(context.quoteId)),
        quoteFrom: speakerOf(byId.get(context.quoteId), contact, book, net),
        empty: all.length === 0,
        pin: active[0] ?? null,
        activeAgreements: active,
        candidates: agreements.filter(a => a.state === 'candidate').map(describeAgreement),
        ledger: agreements.filter(a => !['candidate', 'ignored'].includes(a.state)).map(a => ({ ...describeAgreement(a), history: (a.history ?? []).map(h => ({ text: h.text, reason: h.reason })) })),
        chronicles: data.getChronicles()
            .filter(c => (c.knowerIds ?? []).includes(contactId) || c.visibility === 'public')
            .map(c => ({
                id: c.id,
                text: shownRecord(c, book),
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
            active: !!session.active, pending: !!session.storyPending, lines: [...(session.injectedLines ?? [])], anchor: session.anchor ?? 'continue_story', intent: session.intent ?? '',
            error: session.error || ui.meetError, hasDraft: !!draft, draft: draft ? { anchor: draft.anchor, lines: [...draft.lines], intent: draft.intent ?? '' } : null,
            lastMeet: session.lastMeet ?? null,
            channel,
            canOpen: !cw.phoneOnly && inCurrentChat,
            unavailableReason,
            actionLabel,
        },
    };
}
