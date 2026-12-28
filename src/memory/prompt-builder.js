import { knownMessage } from '../core/bond/state.js';
import { cardMaterial } from './card-import.js';
// 私聊与群聊的请求：把看得见的资料逐条交给 request.js，顺序和开关由词条表决定。
// 默认不设 token 上限，设定卡与近聊窗口完整保留；4000 只是轻快参考线，超出时给温和引导。
// 只有调用方传入正数 budget，或用户在设置里定了 sendBudget 时才按优先级裁剪。数据都先经 selectVisibleContext 裁过可见范围。
import { matchLocalCardBook } from './card-book.js';
import { RECALL_LIMIT, categories, knownText, noteLines, notesOn, personaOf, rankNotes, recentQuery, wholeBook } from './notebook.js';
import { normalizePhoneHistoryLimit, normalizeStoryHistory } from '../storage/basics.js';
import { altKeysFor, feedAudience, feedContext, feedSettings } from '../social/feed-store.js';
import { limitStoryHistory, recentLine } from './context-reader.js';
import { dossierFor, ownStory } from './dossier-source.js';
import { memberPrivates } from './member-private.js';
import { RECOMMENDED_BODY_TOKENS, buildTokenAdvice } from './token-advice.js';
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
export { RECOMMENDED_BODY_TOKENS };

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
    const quiet = isGroup && contact.withUser === false; // 用户不在群里：没有用户的人设、状态和最新输入
    const batchSet = new Set(userBatchIds);
    const all = (thread?.hotMessages ?? []).filter(knownMessage).filter(m => !batchSet.has(m.id) && m.deliveryState !== 'failed' && m.deliveryState !== 'pending');
    const batch = (thread?.hotMessages ?? []).filter(knownMessage).filter(m => batchSet.has(m.id));
    // 被引用的消息可能早于原文窗口，单独给一份只供查引用。
    const lookup = new Map([...(thread?.hotMessages ?? []), ...(opts.quotePool ?? [])].filter(knownMessage).map(m => [m.id, m]));
    const ctx = { mode, now, storyNowText: story?.time ?? '', offsetMinutes };

    const historySettings = normalizeStoryHistory(settings.rules.storyHistory);
    const storyHist = historySettings.enabled ? limitStoryHistory(story?.chatHistory ?? [], historySettings) : [];
    const limits = { storyHistory: storyHist.length, history: opts.maxHistory ?? normalizePhoneHistoryLimit(settings.rules.phoneHistoryLimit), chronicles: 5, story: story?.recent?.length ?? 0, summaries: 2 };
    const minHistory = opts.minHistory ?? 6;
    const dossier = contact.dossier ?? dossierFor(chatState, contact);
    const onlyPersona = contact.profileDeck?.rawPersonaOnly === true;
    const profile2 = resolveContactProfile(onlyPersona ? {
        ...contact, profileDeck: { cards: contact.profileDeck.cards.filter(card => card.kind === 'persona') },
    } : contact);
    const imported = opts.cardImport ?? cardMaterial(chatState.appData?.cardImport);
    const rawCard = !isGroup && !dossier.ready && !contact.profileDeck?.cleanedAt && !onlyPersona
        && (opts.cardImport || (imported?.avatar && (contact.cardAvatar || contact.homeChat?.avatar) === imported.avatar && contact.name === imported.name)) ? imported : null;
    const rawExtras = rawCard ? [...rawCard.fields.map(field => ({ title: field.label, content: field.content })), ...rawCard.entries].filter(entry => !profile2.persona.includes(entry.content.trim())) : [];
    const extras = [...profile2.loreEntries, ...profile2.customCards, ...rawExtras,
        ...(!rawCard && !onlyPersona ? matchLocalCardBook(settings, contact.cardAvatar, [...all.slice(-6), ...batch.slice(-6)].map(m => m.kind !== "retracted" && m.text || "")) : [])];
    limits.extras = extras.length;
    Object.assign(limits, { world: true, relations: true, cast: true, mega: true, own: true });
    const trimmed = { history: 0, chronicles: 0, story: 0, summaries: 0, extras: 0, privates: 0, cast: false, mega: false, world: false, relations: false, own: false };
    const kind = isGroup ? 'group' : 'dm';
    const layout = normalizeLayout(settings.prompts?.layouts?.[kind], kind);
    const on = id => layout.some(b => b.id === id && b.enabled);
    const limitsFeed = feedSettings(settings.feed);
    const round = opts.feedRound ?? (chatState.feed?.rounds ?? 0) + 1;
    // 没到点，但用户刚发了帖、评论或点赞还没人接，也带上，免得石沉大海。
    const around = opts.feedState ?? chatState, audience = feedAudience(around, contactId), waiting = around.feed?.actions?.length > 0;
    const due = !quiet && limitsFeed.enabled && round > 0 && (waiting || round % limitsFeed.every === 0);
    const context = due && on('feed_context') ? feedContext(around, audience, settings) : null;
    const canAlt = due && !isGroup && altKeysFor(chatState.contacts, [contactId], limitsFeed).length;
    const recall = opts.floorPhone || isGroup || !thread?.notebook?.length || !on('notebook_recall') ? [] : opts.recallIds
        ? opts.recallIds.slice(0, wholeBook(settings.notebook) ? undefined : RECALL_LIMIT).map(id => thread.notebook.find(n => !n.deleted && n.id === id)).filter(Boolean)
        : rankNotes(thread.notebook, recentQuery(thread, userBatchIds), RECALL_LIMIT, { now, options: settings.notebook, trace: opts.recallTrace });
    const personaCards = (contact.profileDeck?.cards ?? []).filter(c => c?.kind === 'persona' && c.enabled !== false && String(c.content ?? '').trim()).length;
    const agreements = vis.agreements.filter(a => a.state === 'active');
    const known = stickers.join('、');
    const wrap = (id, content) => tpl => content && tpl(id, { content });
    const rooms = isGroup ? { text: '', count: 0 } : groupRecent({ visible: vis, contacts: chatState.contacts, contactId, settings, now, userLabel, anytime: opts.floorPhone });
    const privates = isGroup ? memberPrivates({ chatState, memberIds: thread.participantIds, userLabel }) : [];
    limits.privates = privates.length;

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
            !quiet && chatState.user?.status && labeled(settings, 'userStatus', chatState.user.status),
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
        trimmed.privates = privates.length - limits.privates;
        for (const [key, text] of Object.entries(optional)) trimmed[key] = !limits[key] && !!text;

        const list = (title, items, line) => items.length ? [title, ...items.map(line)].filter(Boolean).join('\n') : '';
        const included = new Set();
        const images = [];
        const transcriptOptions = { reply: true, lookup, included, images };
        const render = {
            identity: tpl => tpl(quiet ? 'identity_head_group_quiet' : isGroup ? 'identity_head_group' : 'identity_head_dm'),
            persona: () => profile2.persona.trim() && labeled(settings, 'persona', profile2.persona.trim()),
            world: () => limits.world && labeled(settings, 'world', dossier.world),
            relations: () => limits.relations && labeled(settings, 'relations', dossier.relations, '\n'),
            cast: tpl => limits.cast && dossier.cast && tpl('cast', { content: dossier.cast }),
            with_user: tpl => limits.own && !isGroup && ownStory(dossier) && tpl('with_user', { content: ownStory(dossier) }),
            history: () => limits.mega && labeled(settings, 'history', dossier.prior),
            known_scope: tpl => (dossier.ready || limits.privates > 0) && tpl('known_scope'),
            if_setting: wrap('if_setting', dossier.ifSetting),
            member_private: tpl => privates.slice(0, limits.privates).map(row => tpl('member_private', row)).join('\n'),
            extras: () => usedExtras.map(c => labeled(settings, 'extra', c.content, '', { title: c.title || '未命名' })).join('\n'),
            user_persona: wrap('user_persona', quiet || chatState.user?.personaEnabled === false ? '' : personaOf(chatState.user, isGroup ? null : contact, opts.tavernPersona)),
            relation_now: tpl => [thread?.relationNow?.text && tpl('relation_now', { content: thread.relationNow.text }),
                contact.relationships?.toUser && labeled(settings, 'toUser', contact.relationships.toUser)].filter(Boolean).join('\n'),
            c_knows_u: wrap('c_knows_u', knownText(opts.floorPhone ? { knowsUser:thread?.knowsUser } : thread)),
            notebook_recall: wrap('notebook_recall', noteLines(recall)),
            story_opening: () => opts.storyOpening,
            story_history: () => limits.storyHistory && list(promptLabel(settings, 'storyHistory'),
                storyHist.slice(-limits.storyHistory), row => `- ${row.speaker}：${row.text}`),
            mega_summary: () => limits.mega && story?.megaTail && labeled(settings, 'megaSummary', story.megaTail),
            story_recent: () => list(promptLabel(settings, 'storyRecent'), [...recent].reverse(),
                r => `- ${recentLine(r.fm)}`),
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
                ? tpl(quiet ? 'group_quiet_task' : 'group_task', { groupName: opts.groupTask?.name ?? thread.name ?? contact.name,
                    roster: opts.groupTask?.roster ?? opts.personaCard ?? '', amount: groupAmount(settings, around.contacts, audience) })
                : tpl('chat_reply_rules', { knownStickers: known ? `已知表情：${known}` : '当前没有可用表情', amount: talkAmount(settings, 'chat', around.contacts, contactId) }) + (opts.bondChat ? '\n' + opts.bondChat : ''),
            group_actions: tpl => tpl('floor_group_rich', { stickers: known || '暂无' }),
            rich_rules: tpl => tpl('chat_rich_rules', { web: !isGroup && allowSearch && feedCandidates.length, can: opts.can }),
            share_rules: tpl => tpl('chat_share_rules', { searchLine: allowSearch && feedCandidates.length ? feedBlock(feedCandidates, settings) : '' }),
            inner_voice_rules: tpl => contact.perspective === true && tpl('chat_inner_voice_rules'),
            notebook_rules: tpl => !opts.floorPhone && notesOn(thread) && tpl('notebook_rules', { categories: categories.join('、') }),
            feed_rules: tpl => due && feedTaskBlock(tpl, { ...settings, feed: limitsFeed }, 'chat_feed_rules', { altOwner: canAlt ? contact.name : '', floor: opts.floorPhone, feed: around.feed, contacts: around.contacts, people: context?.people ?? audience }),
            mail_rules: tpl => opts.canMail && tpl('mail_chat_rules'),
            voice: () => {
                const voice = String(contact.chatVoice ?? '').trim();
                const style = String(settings.prompts?.globalChatStyle ?? '').trim();
                return [voice && labeled(settings, 'voice', voice, '\n'), style && labeled(settings, 'globalStyle', style, '\n')].filter(Boolean).join('\n');
            },
            input: tpl => quiet ? tpl('group_quiet_input') : [promptLabel(settings, 'signalOpen'), transcript(batch, contact.name, ctx, userLabel, transcriptOptions) || (isGroup && poked && tpl('group_watch')) || '（无）',
                promptLabel(settings, 'signalClose')].filter(Boolean).join('\n'),
        };
        const counts = {
            user_persona: 1, relation_now: 1, c_knows_u: 1, notebook_recall: recall.length,
            persona: personaCards || 1, world: 1, history: 1, relations: 1, cast: 1, with_user: 1, if_setting: 1, member_private: limits.privates, extras: usedExtras.length, story_history: limits.storyHistory,
            story_recent: recent.length, mega_summary: 1, agreements: agreements.length,
            chronicles: chronicles.length, soft_summaries: summaries.length, group_recent: rooms.count, feed_context: context?.count ?? 0,
            peek_notice: 1, story_opening: 1,
        };
        const request = assembleRequest(settings, kind, render, { charName: contact.name, userName: userLabel, bondTask: opts.bondTask });
        const size = id => request.blocks.find(b => b.id === id)?.tokens ?? 0;
        const grouped = names => request.parts.filter(p => names.includes(p.group)).reduce((n, p) => n + size(p.id), 0);
        const breakdown = {
            persona: size('persona') + size('with_user'), world: size('world') + size('history') + size('if_setting'), relations: size('relations') + size('cast'),
            extras: size('extras'), extrasCount: size('extras') ? usedExtras.length : 0,
            voice: size('voice'), history: size('transcript') + size('input'),
            memory: grouped(['记忆 · 正文', '记忆 · 手机', '记忆 · 我和 TA']),
        };
        for (const block of request.blocks) if (Object.hasOwn(counts, block.id)) block.count = block.empty ? 0 : counts[block.id];
        return { ...request, breakdown, included, images };
    }

    // 按裁剪先后排：总览、旧剧情、世界观、关系、对用户与经历。人设和 IF 设定永远保留。
    const optional = { cast: dossier.cast, mega: story?.megaTail || dossier.prior, world: dossier.world, relations: dossier.relations, own: !isGroup && ownStory(dossier) };
    let result = assemble();
    // 默认不设上限；调用方传了正数 budget 或用户定了每次上限时，才按优先级做可选硬裁剪
    if (hasHardBudget) {
        while (result.bodyTokens > budget) {
            if (limits.history > minHistory) limits.history = Math.max(minHistory, limits.history - 4);
            else if (limits.summaries > 0) limits.summaries--;
            else if (limits.chronicles > 2) limits.chronicles--;
            else if (limits.story > 1) limits.story -= Math.ceil((limits.story - 1) / 6); // 摘要可能有几十条，别一条条试
            else if (limits.storyHistory > 0) limits.storyHistory--;
            else if (limits.history > 2) limits.history -= 2;
            else if (limits.privates > 0) limits.privates--;
            else if (!rawCard && limits.extras > 0) limits.extras--;
            else {
                const next = Object.keys(optional).find(key => limits[key] && optional[key]);
                if (!next) break;
                limits[next] = false;
            }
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
