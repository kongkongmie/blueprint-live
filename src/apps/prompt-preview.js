import { bondChatPrompt } from '../core/bond/chat-prompt.js';
// 本轮实际提示词只读预览（纯函数，0 网络请求）：按联系人当前世界模式与待发送草稿，组装将发给模型的 system / user 提示词。
import { ownPrompt } from '../core/own/state.js';
import { resolveContactWorld } from '../core/contact-world.js';
import { buildChatMessages, estimateTokens } from '../memory/prompt-builder.js';
import { resolvePhoneClock, upcomingAnniversaries } from '../realtime/clocks.js';

// 编排页只读试排。缺联系人时使用独立示例，不写联系人或草稿。
export function buildLayoutPreview(data, kind, contactId) {
    // 私聊和群聊拿真实资料与草稿试拼，别的场景用示例输入。
    if (!['dm', 'group'].includes(kind)) return { ...data.prompts.scene(kind, contactId), example: true };
    const contacts = data.getContacts().filter(c => c.kind !== 'group');
    const contact = contacts.find(c => c.id === contactId)
        ?? contacts.find(c => data.isContactInCurrentChat?.(c.id)) ?? contacts[0];
    if (contact) return { ...buildPromptPreview(data, contact.id, kind), contact };
    const sample = { id: 'example', name: '沈既白', personaCard: '经营旧书店，话少，习惯把银杏叶夹在书里。', personaSource: 'phone' };
    const preview = buildPromptPreview({
        getSettings: data.getSettings, getContact: () => sample, getWorldState: data.getWorldState,
        getDrafts: () => [{ id: 'draft', kind: 'text', text: '书店关门早，今晚改在车站见？' }],
    }, sample.id, kind);
    return { ...preview, contact: sample, example: true };
}

export function buildPromptPreview(data, contactId, kind, pending = null) {
    const contact = data.getContact(contactId);
    if (!contact) return null;

    const settings = data.getSettings();
    const phone = data.getPhoneState?.() ?? {};
    const world = data.getWorldState();
    const curChatId = data.getCurrentHomeChat?.() ?? null;
    const cw = resolveContactWorld(contact, world, curChatId, phone);

    const rawThread = phone.threads?.[contactId];
    const baseMsgs = rawThread?.hotMessages ?? data.getMessages?.(contactId) ?? [];
    const drafts = pending?.direct ? [] : [...(data.getDrafts?.(contactId) ?? [])];
    if (pending?.message) drafts.push({ ...pending.message, id: '__live_preview_pending' });
    const draftMsgs = drafts.map(d => ({
        ...d,
        from: 'me',
        createdAt: d.createdAt ?? world.clock,
        deliveryState: 'sent',
        visibility: 'private',
    }));

    const threadClone = {
        ...(rawThread ? structuredClone(rawThread) : { id: contactId, kind: 'dm', softSummaries: [] }),
        hotMessages: [...structuredClone(baseMsgs), ...draftMsgs],
    };
    if (kind) threadClone.kind = kind;
    const userBatchIds = draftMsgs.map(d => d.id);

    const contacts = {};
    for (const c of data.getContacts?.() ?? []) contacts[c.id] = c;
    contacts[contactId] = contact;

    const chatState = {
        ...(data.getDossierContext?.() ?? {}),
        feed: data.feed?.snapshot(),
        worldMode: cw.worldMode,
        user: world.user,
        contacts,
        threads: { ...Object.fromEntries(Object.entries(phone.threads ?? {}).filter(([, t]) => (t.kind === 'group' && t.participantIds?.includes(contactId)) || (contact.kind === 'group' && contact.participantIds?.includes(t.id)))), [contactId]: threadClone },
        agreements: data.getAgreements?.() ?? data.getAgreements?.(contactId) ?? [],
        chronicles: data.getChronicles?.() ?? [],
    };

    const st = cw.inHome ? (data.getStoryNow?.() ?? null) : null;
    const recent = st?.recent?.length ? st.recent : (st?.plot || st?.scene || st?.anchor ? [{ fm: st }] : []);
    const story = st ? { time: st.time ?? '', recent, chatHistory: st.chatHistory ?? [], megaTail: st.megaTail ?? '' } : null;

    const baseClock = data.getClockState?.() ?? null;
    const clockInfo = cw.worldMode === baseClock?.worldMode
        ? baseClock
        : resolvePhoneClock({
            worldMode: cw.worldMode,
            calendarAnchor: cw.calendarAnchor,
            storyTime: story?.time ?? '',
            now: world.clock,
            offsetMinutes: baseClock?.offsetMinutes,
        });

    const weatherSummary = cw.worldMode === 'parallel'
        ? ''
        : (data.getCachedWeather?.(contactId)?.summary ?? '');
    const anniversaries = cw.worldMode === 'story_attached'
        ? []
        : upcomingAnniversaries(phone.anniversaries ?? world.anniversaries ?? [], clockInfo.dateStr, 7);

    const own = ownPrompt(settings, contacts, contact.kind === 'group' ? contact.participantIds ?? [] : [contactId], world.clock, { user: phone.user, name: data.getUserProfile?.()?.name }, threadClone.hotMessages);
    const { messages, meta } = buildChatMessages({
        can: own.can, nowNote: own.note, settings,
        chatState,
        contactId,
        userBatchIds,
        bondChat: bondChatPrompt(settings, contact, phone.threads?.[contactId]?.bond),
        story,
        now: world.clock,
        stickers: data.listStickers?.({ contactId }) ?? [],
        tavernPersona: data.getPersona?.().fallback,
        userName: data.getUserProfile?.()?.name ?? '',
        clockInfo,
        weatherSummary,
        anniversaries,
        cadenceMode: settings.rules?.replyCadence,
        offsetMinutes: clockInfo?.offsetMinutes,
    });

    return {
        system: messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n'),
        user: messages.filter(m => m.role === 'user').map(m => m.content).join('\n\n'),
        blocks: meta.blocks,
        messages,
        tokens: meta.tokens,
        innerVoiceRuleTokens: meta.innerVoiceRuleTokens,
        innerVoiceOutputTokens: meta.innerVoiceRuleTokens ? estimateTokens('心声 2：' + '心'.repeat(80)) : 0,
        bodyTokens: meta.bodyTokens ?? meta.tokens,
        headTailTokens: meta.headTailTokens ?? 0,
        budget: meta.budget,
        hardCapped: !!meta.hardCapped,
        overBudget: meta.overBudget,
        softLimit: meta.softLimit,
        aboveSoftLimit: !!meta.aboveSoftLimit,
        tokenAdvice: meta.tokenAdvice ?? null,
        trimmed: meta.trimmed,
        worldMode: cw.worldMode,
        draftCount: drafts.filter(d => !d.sending).length,
    };
}
