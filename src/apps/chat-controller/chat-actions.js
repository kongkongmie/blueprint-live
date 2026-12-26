import { canQuote } from '../../memory/message-format.js';

async function guarded(fn) {
    try { return { ok: true, value: await fn() }; } catch (error) { return { ok: false, error }; }
}

export function createChatActions(context) {
    const { data, contactId, openedContext, paymentContext, loadedShards, ui, touch, messages, view } = context;

    function menu(msgId) {
        const msg = messages().find(m => m.id === msgId);
        if (!msg || msg.archived || !data.isEnabled()) return {};
        return {
            quote: canQuote(msg),
            retract: !!data.canRetractMessage?.(msg),
            record: canQuote(msg) && !!data.canMarkForStory?.(contactId),
        };
    }

    const actions = {
        menu,
        setQuote(msgId) {
            if (msgId && !menu(msgId).quote) return;
            context.quoteId = msgId || '';
            touch('quote');
        },
        retract: msgId => guarded(() => data.retractMessage(contactId, msgId)),
        seeRetraction: msgId => data.seeRetractingMessage?.(contactId, msgId),
        retractionText(msgId) {
            const msg = messages().find(m => m.id === msgId);
            if (msg?.kind !== 'retracted' || data.isRetractionPending?.(contactId, msgId)) return '';
            return msg.from === 'me' || msg.retracted?.seenByUser ? msg.retracted?.text ?? '' : '';
        },
        previewRecord: msgId => data.previewStoryMark(contactId, msgId),
        recordMessage: (msgId, options) => guarded(() => data.markMessagesForStory(contactId, [msgId], options)),
        setDraft: text => { ui.draft = String(text ?? ''); },
        async queue(text) {
            const body = String(text ?? ui.draft).trim();
            if (!body) return { ok: false, error: new Error('消息不能为空') };
            ui.draft = '';
            ui.error = null;
            const quoted = context.quoteId;
            const r = await guarded(() => data.queueDraft(contactId, { text: body, ...(quoted ? { quoteId: quoted } : {}) }));
            if (!r.ok) ui.draft = body;
            else if (quoted && context.quoteId === quoted) actions.setQuote('');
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
            const quoted = context.quoteId;
            const r = await guarded(() => data.commitDrafts(contactId, { text: extra, ...(quoted ? { quoteId: quoted } : {}) }));
            if (!r.ok && hadExtra) ui.draft = extra;
            else if (r.ok && hadExtra && quoted && context.quoteId === quoted) actions.setQuote('');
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
        // —— 线下模式
        async openMeet() { ui.meetError = ''; return guarded(() => data.openMeetPreview(contactId)); },
        setAnchor: anchor => guarded(() => data.updateMeetDraft(contactId, { anchor })),
        setLines: lines => guarded(() => data.updateMeetDraft(contactId, { lines })),
        setIntent: intent => guarded(() => data.updateMeetDraft(contactId, { intent })),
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
            if (!r.ok) ui.meetError = r.error?.message ?? '没写成';
            touch('meet-done');
            return r;
        },
        part: () => guarded(() => data.partMeet(contactId)),
        dismissTokenTip() { ui.tokenTipDismissed = true; touch('token-tip'); return { ok: true }; },
    };
    return actions;
}
