import { knownMessage } from '../core/bond/state.js';
import { cardMaterial } from './card-import.js';
// 私聊与群聊的请求：把看得见的资料逐条交给 request.js，顺序和开关由词条表决定。
// 默认不设 token 上限，设定卡与近聊窗口完整保留；4000 只是轻快参考线，超出时给温和引导。
// 只有调用方传入正数 budget，或用户在设置里定了 sendBudget 时才按优先级裁剪。数据都先经 selectVisibleContext 裁过可见范围。
import { matchLocalCardBook } from './card-book.js';
import { RECALL_LIMIT, categories, knownText, noteLines, notesOn, personaOf, rankNotes, recentQuery, wholeBook } from './notebook.js';
import { normalizePhoneHistoryLimit, normalizeStoryHistory } from '../storage/basics.js';
import { altKeysFor, feedAudience, feedContext, feedSettings } from '../social/feed-store.js';
import { limitStoryHistory } from './context-reader.js';
import { selectVisibleContext } from '../core/visibility.js';
import { feedBlock as feedTaskBlock, groupAmount, labeled, talkAmount, promptLabel, renderTemplate, resolvePrompt } from './prompts.js';
import { messageLine } from './message-format.js';
import { STAY_KINDS } from './stay-format.js';
import { groupRecent } from './group-recent.js';
import { clockText, timeLabel } from './relative-time.js';
import { deviceOffset } from '../realtime/device-zone.js';
import { resolveContactProfile } from './card-cleaner.js';
import { normalizeLayout } from './prompt-layout.js';
import { assembleRequest, estimateTokens } from './request.js';

export { estimateTokens };
export const RECOMMENDED_BODY_TOKENS = 4000;

/** 根据最终装配分项生成纯说明性、非阻断的减 token 引导。 */
export function buildTokenAdvice({
    bodyTokens, headTailTokens = 0, softLimit = RECOMMENDED_BODY_TOKENS,
    hasDeck = false, isPhoneOnly = false, breakdown = {}
}) {
    const level = bodyTokens > softLimit * 2 ? 'very_heavy' : (bodyTokens > softLimit ? 'heavy' : 'light');
    const summary = level === 'light'
        ? ''
        : level === 'very_heavy'
            ? `提示词约 ${bodyTokens} tokens，明显超过建议值 ${softLimit}。仍会完整发送，建议先精简。`
            : `提示词约 ${bodyTokens} tokens（建议值 ${softLimit}），不会自动裁剪。想回复更快可以精简。`;

    const suggestions = [];
    if (level !== 'light') {
        const persona = breakdown.persona ?? 0;
        const extras = breakdown.extras ?? 0;
        const extrasCount = breakdown.extrasCount ?? 0;
        const worldRel = (breakdown.world ?? 0) + (breakdown.relations ?? 0);
        const history = breakdown.history ?? 0;

        if (!hasDeck && !isPhoneOnly && persona >= 1200) {
            suggestions.push({
                id: 'uncleaned_card',
                action: 'clean',
                tokens: persona,
                text: '还没整理过设定。让模型整理成卡组后，回信会更快；人设可以照搬原文',
            });
        }
        if (extras >= 600 && extrasCount > 0) {
            suggestions.push({
                id: 'many_extras',
                action: 'deck',
                tokens: extras,
                text: `已启用 ${extrasCount} 张世界书 / 补充卡（约 ${extras} token），可在设定卡组临时关掉当下用不到的条目`,
            });
        }
        if (persona >= 2200) {
            suggestions.push({
                id: 'heavy_persona',
                action: 'deck',
                tokens: persona,
                text: `人设约 ${persona} token，若觉得回信偏慢，可在设定卡组精简或改用「仅去杂讯 / AI 精简」重洗`,
            });
        }
        if (worldRel >= 1000) {
            suggestions.push({
                id: 'heavy_world_rel',
                action: 'deck',
                tokens: worldRel,
                text: `世界观、历史故事与关系图合计约 ${worldRel} token，可在设定卡组适当精简或先关掉部分卡片`,
            });
        }
        if (history >= 1400) {
            suggestions.push({
                id: 'long_history',
                action: 'summary',
                tokens: history,
                text: `近期对话较长（约 ${history} token），整理小结后会变短`,
            });
        }
        suggestions.sort((a, b) => (b.tokens - a.tokens) || (a.action === 'clean' ? -1 : b.action === 'clean' ? 1 : 0));
        if (suggestions.length > 3) suggestions.length = 3;
        if (!suggestions.length) {
            suggestions.push({
                id: 'general_deck',
                action: 'deck',
                tokens: bodyTokens,
                text: '可在设定卡组里关闭暂时用不到的卡片，回信更快也更省',
            });
        }
    }

    return {
        level,
        softLimit,
        bodyTokens,
        headTailTokens,
        totalTokens: bodyTokens + headTailTokens,
        breakdown: { ...breakdown, headTail: headTailTokens },
        summary,
        suggestions,
    };
}

// 取末尾 n 条；n<=0 时返回空（避免 slice(-0) 把整组都带上）。
const lastN = (arr, n) => (n > 0 ? arr.slice(-n) : []);

const BURST_GAP = 20 * 60_000;

// 外网来的标题摘要是不可信文本：去掉方括号与换行，防它冒充行协议
const plainLine = s => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/\[/g, '【').replace(/\]/g, '】').trim();

/** 「逛」：本轮刷到的真实内容（内核已挑好 0–3 条），模型最多转发 1 条。 */
export function feedBlock(items, settings) {
    const rows = items.map(it => `${it.ref}｜${plainLine(it.sourceLabel)}｜${plainLine(it.title)}${it.summary ? `｜${plainLine(it.summary)}` : ''}`);
    return renderTemplate(resolvePrompt('chat_real_feed', settings).text, { items: rows.join('\n') });
}

function transcript(messages, name, ctx, userSpeaker, options) {
    const lines = [];
    let lastTs = null, lastStory = null;
    for (const m of messages) {
        if (m.kind === 'sep') continue;
        const story = ctx.mode === 'story_attached';
        if (story ? (m.storyTime && m.storyTime !== lastStory) : (lastTs == null || m.createdAt - lastTs > BURST_GAP)) {
            const label = timeLabel({ ts: m.createdAt, storyTime: m.storyTime }, ctx);
            if (label) lines.push(`—— ${label} ——`);
        }
        lastTs = m.createdAt; lastStory = m.storyTime ?? lastStory;
        lines.push(messageLine(m, m.visibility === 'group' && m.speaker ? m.speaker : name, userSpeaker, options));
        if (m.from === 'me' && m.kind === 'image' && m.imagePending === true && m.src) options.images.push(m);
    }
    return lines.join('\n');
}

export function agreementLine(a, ctx) {
    const when = a.whenAt != null ? timeLabel({ ts: a.whenAt, storyTime: a.whenText }, ctx) || a.whenText : a.whenText;
    let s = `- ${a.text}${when ? `（${when}）` : ''}`;
    const changes = (a.history ?? []).filter(h => h.reason === 'rescheduled');
    if (changes.length) s += `；已改期，原定「${changes[changes.length - 1].text}」不再有效`;
    return s;
}

/**
 * 主入口。
 * opts: { settings, chatState, contactId, userBatchIds, story, now, offsetMinutes, stickers,
 *         budget=null(仅显式传正数时硬裁剪), softLimit=4000(参考轻快线，只产引导不裁剪), maxHistory=50, minHistory=6 }
 * 返回 { messages, meta:{ tokens, bodyTokens, headTailTokens, budget, hardCapped, overBudget, softLimit, aboveSoftLimit, tokenAdvice, trimmed, ... } }
 */
export function buildChatMessages(opts) {
    const {
        settings, chatState, contactId, userBatchIds = [], story = null, now, stickers = [],
        clockInfo = null, weatherSummary = '', anniversaries = [], poked = false, cadenceMode = '', allowSearch = false, feedCandidates = [],
        userName = '',
    } = opts;
    const offsetMinutes = opts.offsetMinutes ?? deviceOffset(opts.now ?? Date.now());
    const wanted = opts.budget > 0 ? opts.budget : settings.rules?.sendBudget;
    const hasHardBudget = Number.isFinite(wanted) && wanted > 0;
    const budget = hasHardBudget ? wanted : null;
    const softLimit = Number.isFinite(opts.softLimit) && opts.softLimit > 0 ? opts.softLimit : RECOMMENDED_BODY_TOKENS;
    const mode = chatState.worldMode;
    const vis = selectVisibleContext(chatState, { kind: 'dm', contactId });
    const contact = vis.contacts[contactId];
    if (!contact) throw new Error(`找不到联系人 ${contactId}`);
    const thread = vis.threads[contactId];
    const explicitUser = String(userName ?? '').trim();
    const stateUser = String(chatState.user?.displayName ?? '').trim();
    // 取不到昵称时用「用户」，绝不回落成奇怪的「我：」。
    const userLabel = [explicitUser, stateUser].find(name => name && name !== '我') || '用户';
    const isGroup = thread?.kind === 'group';
    const batchSet = new Set(userBatchIds);
    const all = (thread?.hotMessages ?? []).filter(knownMessage).filter(m => !batchSet.has(m.id) && m.deliveryState !== 'failed' && m.deliveryState !== 'pending');
    const batch = (thread?.hotMessages ?? []).filter(knownMessage).filter(m => batchSet.has(m.id));
    // 被引用的消息可能早于原文窗口，单独给一份只供查引用。
    const lookup = new Map([...(thread?.hotMessages ?? []), ...(opts.quotePool ?? [])].filter(knownMessage).map(m => [m.id, m]));
    const ctx = { mode, now, storyNowText: story?.time ?? '', offsetMinutes };

    const historySettings = normalizeStoryHistory(settings.rules.storyHistory);
    const storyHist = historySettings.enabled ? limitStoryHistory(story?.chatHistory ?? [], historySettings) : [];
    const limits = { storyHistory: storyHist.length, history: opts.maxHistory ?? normalizePhoneHistoryLimit(settings.rules.phoneHistoryLimit), chronicles: 5, story: historySettings.summaryFloors, summaries: 2 };
    const minHistory = opts.minHistory ?? 6;
    // 设定卡组（旧联系人没有卡组时 = 旧 personaCard，零回归）
    const onlyPersona = contact.profileDeck?.rawPersonaOnly === true;
    const profile2 = resolveContactProfile(onlyPersona ? {
        ...contact, profileDeck: { cards: contact.profileDeck.cards.filter(card => card.kind === 'persona') },
    } : contact);
    const imported = opts.cardImport ?? cardMaterial(chatState.appData?.cardImport);
    const rawCard = !isGroup && !contact.profileDeck?.cleanedAt && !onlyPersona
        && (opts.cardImport || (imported?.avatar && (contact.cardAvatar || contact.homeChat?.avatar) === imported.avatar && contact.name === imported.name)) ? imported : null;
    const rawExtras = rawCard ? [...rawCard.fields.map(field => ({ title: field.label, content: field.content })), ...rawCard.entries].filter(entry => !profile2.persona.includes(entry.content.trim())) : [];
    const extras = [...profile2.loreEntries, ...profile2.customCards, ...rawExtras,
        ...(!rawCard && !onlyPersona ? matchLocalCardBook(settings, contact.cardAvatar, [...all.slice(-6), ...batch.slice(-6)].map(m => m.kind !== "retracted" && m.text || "")) : [])];
    limits.extras = extras.length;
    limits.world = true;
    limits.relations = true;
    const trimmed = { history: 0, chronicles: 0, story: 0, summaries: 0, extras: 0, world: false, relations: false };
    const kind = isGroup ? 'group' : 'dm';
    const layout = normalizeLayout(settings.prompts?.layouts?.[kind], kind);
    const on = id => layout.some(b => b.id === id && b.enabled);
    const limitsFeed = feedSettings(settings.feed);
    const round = opts.feedRound ?? (chatState.feed?.rounds ?? 0) + 1;
    // 没到点，但用户刚发了帖、评论或点赞还没人接，也带上，免得石沉大海。
    const around = opts.feedState ?? chatState, audience = feedAudience(around, contactId), waiting = around.feed?.actions?.length > 0;
    const due = limitsFeed.enabled && round > 0 && (waiting || round % limitsFeed.every === 0);
    const context = due && on('feed_context') ? feedContext(around, audience, settings) : null;
    const canAlt = due && !isGroup && altKeysFor(chatState.contacts, [contactId], limitsFeed).length;
    const recall = isGroup || !thread?.notebook?.length || !on('notebook_recall') ? [] : opts.recallIds
        ? opts.recallIds.slice(0, wholeBook(settings.notebook) ? undefined : RECALL_LIMIT).map(id => thread.notebook.find(n => !n.deleted && n.id === id)).filter(Boolean)
        : rankNotes(thread.notebook, recentQuery(thread, userBatchIds), RECALL_LIMIT, { now, options: settings.notebook, trace: opts.recallTrace });
    const cards = Array.isArray(contact.profileDeck?.cards) ? contact.profileDeck.cards : [];
    const countCards = id => cards.filter(c => c?.kind === id && c.enabled !== false && String(c.content ?? '').trim()).length;
    const agreements = vis.agreements.filter(a => a.state === 'active');
    const known = stickers.join('、');
    const wrap = (id, content) => tpl => content && tpl(id, { content });
    const rooms = isGroup ? { text: '', count: 0 } : groupRecent({ visible: vis, contactId, settings, now, userLabel });

    function renderNow(tpl) {
        let nowLine = '';
        if (mode === 'story_attached') {
            nowLine = story?.time ? `现在（故事里）：${story.time}` : '';
        } else if (mode === 'parallel') {
            nowLine = `现在（平行陪伴，跨次元通讯）：${clockInfo ? `${clockInfo.weekday}${clockInfo.period} ${clockInfo.clock}` : clockText(now, offsetMinutes)}`;
        } else {
            nowLine = clockInfo
                ? `现在：${clockInfo.displayDate} ${clockInfo.weekday}${clockInfo.period} ${clockInfo.clock}${clockInfo.festival ? `（今天是${clockInfo.festival}）` : ''}`
                : `现在：${clockText(now, offsetMinutes)}`;
        }
        const annLine = anniversaries?.length
            ? labeled(settings, 'anniversary', anniversaries.map(a => `${a.title}（${a.label}${a.years ? `·第${a.years}年` : ''}）`).join('；'))
            : '';
        const status = [
            contact.doing && labeled(settings, 'doing', contact.doing),
            opts.nowNote,
            !isGroup && chatState.stayNow?.contactId === contactId && promptLabel(settings, 'staying', { what: STAY_KINDS[chatState.stayNow.what] }),
            chatState.user?.status && labeled(settings, 'userStatus', chatState.user.status),
            nowLine,
            mode !== 'parallel' && weatherSummary && labeled(settings, 'weather', weatherSummary),
            annLine,
        ].filter(Boolean);
        const statusLines = status.length ? [promptLabel(settings, 'now'), ...status].filter(Boolean) : [];
        if ((contact.presence === 'busy' || contact.presence === 'asleep') && (poked || cadenceMode === 'instant')) {
            const presenceText = contact.presence === 'asleep' ? '可能睡了' : '忙线';
            statusLines.push(tpl('chat_poke_hint', { presenceText, doing: contact.doing || '手头正有事' }));
        }
        return statusLines.join('\n');
    }

    function assemble() {
        const history = all.slice(-limits.history);
        // 保留 F2 硬预算取窗语义（包括上限为零时的 slice(-0)），计数按实际入选项。
        const summaries = lastN(vis.softSummaries, limits.summaries);
        const chronicles = lastN(vis.chronicles, limits.chronicles);
        const recent = (story?.recent ?? []).slice(0, limits.story);
        const usedExtras = extras.slice(0, limits.extras);
        trimmed.history = all.length - history.length;
        trimmed.chronicles = vis.chronicles.length - chronicles.length;
        trimmed.summaries = vis.softSummaries.length - summaries.length;
        trimmed.extras = extras.length - usedExtras.length;
        trimmed.world = !limits.world && !!(profile2.world || profile2.history);
        trimmed.relations = !limits.relations && !!profile2.relations;

        const list = (title, items, line) => items.length ? [title, ...items.map(line)].filter(Boolean).join('\n') : '';
        const included = new Set();
        const images = [];
        const transcriptOptions = { reply: true, lookup, included, images };
        const render = {
            identity: tpl => tpl(isGroup ? 'identity_head_group' : 'identity_head_dm'),
            persona: () => profile2.persona.trim() && labeled(settings, 'persona', profile2.persona.trim()),
            world: () => limits.world && profile2.world && labeled(settings, 'world', profile2.world),
            history: () => limits.world && profile2.history && labeled(settings, 'history', profile2.history),
            relations: () => limits.relations && profile2.relations && labeled(settings, 'relations', profile2.relations, '\n'),
            extras: () => usedExtras.map(c => labeled(settings, 'extra', c.content, '', { title: c.title || '未命名' })).join('\n'),
            user_persona: wrap('user_persona', chatState.user?.personaEnabled === false ? '' : personaOf(chatState.user, isGroup ? null : contact, opts.tavernPersona)),
            relation_now: tpl => [thread?.relationNow?.text && tpl('relation_now', { content: thread.relationNow.text }),
                contact.relationships?.toUser && labeled(settings, 'toUser', contact.relationships.toUser)].filter(Boolean).join('\n'),
            c_knows_u: wrap('c_knows_u', knownText(thread)),
            notebook_recall: wrap('notebook_recall', noteLines(recall)),
            story_opening: () => opts.storyOpening,
            story_history: () => limits.storyHistory && list(promptLabel(settings, 'storyHistory'),
                storyHist.slice(-limits.storyHistory), row => `- ${row.speaker}：${row.text}`),
            mega_summary: () => story?.megaTail && labeled(settings, 'megaSummary', story.megaTail),
            story_recent: () => list(promptLabel(settings, 'storyRecent'), [...recent].reverse(),
                r => `- ${[r.fm.time, r.fm.plot || r.fm.scene, r.fm.anchor && `锚点：${r.fm.anchor}`].filter(Boolean).join('｜')}`),
            agreements: () => list(promptLabel(settings, 'agreements'), agreements, a => agreementLine(a, ctx)),
            chronicles: () => list(promptLabel(settings, 'chronicles'), chronicles, c => {
                const label = timeLabel({ ts: c.createdAt, storyTime: c.storyTime }, ctx);
                return `- ${label ? `${label}：` : ''}${c.text}`;
            }),
            soft_summaries: () => list(promptLabel(settings, isGroup ? 'groupSummaries' : 'softSummaries'), summaries, s => `- ${s.diaryText}`),
            group_recent: () => rooms.text,
            feed_context: () => context?.text,
            peek_notice: () => opts.peekNotice,
            now: renderNow, avatar_rules: opts.avatarChoices?.render ?? (() => false),
            transcript: () => {
                // 先走历史、再走本轮，图片按时间先后收集。
                const lines = history.length ? transcript(history, contact.name, ctx, userLabel, transcriptOptions) : '';
                return lines && [promptLabel(settings, 'transcript'), lines].filter(Boolean).join('\n');
            },
            task: tpl => isGroup
                ? tpl('group_task', { groupName: opts.groupTask?.name ?? thread.name ?? contact.name,
                    roster: opts.groupTask?.roster ?? opts.personaCard ?? '', amount: groupAmount(settings, around.contacts, audience) })
                : tpl('chat_reply_rules', { knownStickers: known ? `已知表情：${known}` : '当前没有可用表情', amount: talkAmount(settings, 'chat', around.contacts, contactId) }) + (opts.bondChat ? '\n' + opts.bondChat : ''),
            group_actions: tpl => tpl('floor_group_rich', { stickers: known || '暂无' }),
            rich_rules: tpl => tpl('chat_rich_rules', { web: !isGroup && allowSearch && feedCandidates.length, can: opts.can }),
            share_rules: tpl => tpl('chat_share_rules', { searchLine: allowSearch && feedCandidates.length ? feedBlock(feedCandidates, settings) : '' }),
            inner_voice_rules: tpl => contact.perspective === true && tpl('chat_inner_voice_rules'),
            notebook_rules: tpl => notesOn(thread) && tpl('notebook_rules', { categories: categories.join('、') }),
            feed_rules: tpl => due && feedTaskBlock(tpl, { ...settings, feed: limitsFeed }, 'chat_feed_rules', { altOwner: canAlt ? contact.name : '', floor: opts.floorPhone, feed: around.feed, contacts: around.contacts, people: context?.people ?? audience }),
            mail_rules: tpl => opts.canMail && tpl('mail_chat_rules'),
            voice: () => {
                const voice = String(contact.chatVoice ?? '').trim();
                const style = String(settings.prompts?.globalChatStyle ?? '').trim();
                return [voice && labeled(settings, 'voice', voice, '\n'), style && labeled(settings, 'globalStyle', style, '\n')].filter(Boolean).join('\n');
            },
            input: tpl => [promptLabel(settings, 'signalOpen'), transcript(batch, contact.name, ctx, userLabel, transcriptOptions) || (isGroup && poked && tpl('group_watch')) || '（无）',
                promptLabel(settings, 'signalClose')].filter(Boolean).join('\n'),
        };
        const counts = {
            user_persona: 1, relation_now: 1, c_knows_u: 1, notebook_recall: recall.length,
            persona: countCards('persona') || 1, world: countCards('world'), history: countCards('history'),
            relations: countCards('relations'), extras: usedExtras.length, story_history: limits.storyHistory,
            story_recent: recent.length, mega_summary: 1, agreements: agreements.length,
            chronicles: chronicles.length, soft_summaries: summaries.length, group_recent: rooms.count, feed_context: context?.count ?? 0,
            peek_notice: 1, story_opening: 1,
        };
        const request = assembleRequest(settings, kind, render, { charName: contact.name, userName: userLabel, bondTask: opts.bondTask });
        const size = id => request.blocks.find(b => b.id === id)?.tokens ?? 0;
        const grouped = names => request.parts.filter(p => names.includes(p.group)).reduce((n, p) => n + size(p.id), 0);
        const breakdown = {
            persona: size('persona'), world: size('world') + size('history'), relations: size('relations'),
            extras: size('extras'), extrasCount: size('extras') ? usedExtras.length : 0,
            voice: size('voice'), history: size('transcript') + size('input'),
            memory: grouped(['记忆 · 正文', '记忆 · 手机', '记忆 · 我和 TA']),
        };
        for (const block of request.blocks) if (Object.hasOwn(counts, block.id)) block.count = block.empty ? 0 : counts[block.id];
        return { ...request, breakdown, included, images };
    }

    let result = assemble();
    // 默认不设上限；调用方传了正数 budget 或用户定了每次上限时，才按优先级做可选硬裁剪（人设永远保留）
    if (hasHardBudget) {
        while (result.bodyTokens > budget) {
            if (limits.history > minHistory) limits.history = Math.max(minHistory, limits.history - 4);
            else if (limits.summaries > 0) limits.summaries--;
            else if (limits.chronicles > 2) limits.chronicles--;
            else if (limits.story > 1) limits.story--;
            else if (limits.storyHistory > 0) limits.storyHistory--;
            else if (limits.history > 2) limits.history -= 2;
            else if (!rawCard && limits.extras > 0) limits.extras--;
            else if (limits.world && (profile2.world || profile2.history)) limits.world = false;
            else if (limits.relations && profile2.relations) limits.relations = false;
            else break;
            result = assemble();
        }
    }
    const { messages, blocks, breakdown: lastBreakdown, bodyTokens, headTailTokens } = result;
    const rulesTokens = Math.max(
        0,
        bodyTokens
        - lastBreakdown.persona - lastBreakdown.world - lastBreakdown.relations
        - lastBreakdown.extras - lastBreakdown.voice - lastBreakdown.history - lastBreakdown.memory,
    );
    const breakdown = { ...lastBreakdown, rules: rulesTokens };
    const tokenAdvice = buildTokenAdvice({
        bodyTokens,
        headTailTokens,
        softLimit,
        hasDeck: profile2.hasDeck,
        isPhoneOnly: contact.personaSource === 'phone',
        breakdown,
    });
    return {
        messages,
        // 图片附在最新输入那条消息上。
        transcriptMessage: result.messageOf('input'),
        imageCandidates: result.images,
        includedUserMsgIds: [...result.included],
        meta: {
            userLabel,
            blocks,
            innerVoiceRuleTokens: blocks.find(b => b.id === 'inner_voice_rules')?.tokens ?? 0,
            recallIds: blocks.some(b => b.id === 'notebook_recall' && !b.empty) ? recall.map(n => n.id) : [],
            feedActionIds: context?.actionIds ?? [], feedNames: { apps: around.feed?.apps },
            tokens: result.tokens,
            bodyTokens,
            headTailTokens,
            budget,
            hardCapped: hasHardBudget,
            overBudget: hasHardBudget ? bodyTokens > budget : false,
            softLimit,
            aboveSoftLimit: bodyTokens > softLimit,
            tokenAdvice,
            trimmed: { ...trimmed },
        },
    };
}
