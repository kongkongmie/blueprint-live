import { resolveFloorFaces } from '../avatar/floor.js';
import { floorBondPrompt, floorBondReply } from '../bond/floor-reply.js';
import { CARD_TOKEN_LIMIT } from '../../memory/card-kind.js';
import { LiveError } from '../errors.js';
import { splitFeed } from '../../social/feed-protocol.js';
import { parseReply, stripThinking } from '../../memory/line-protocol.js';
import { chatStickers } from '../../stickers/sent.js';
import { dropEchoes } from '../../memory/echo-lines.js';
import { withTranslations } from '../../memory/translation.js';
import { matchQuote } from '../../memory/message-format.js';
import { clockText } from '../../memory/relative-time.js';
import { buildRoundRecord } from '../../memory/round-record.js';
import { chatFeedEvents } from '../floor-feed.js';
import { candidateEvents } from '../floor-agreements.js';
import { lastFloorEntry, readFloor } from '../../storage/floor-replay.js';
import { parseGroupReply } from '../floor-groups.js';
import { settleByReply, storable, withInputImages } from '../floor-rich.js';
import { myPat, OWN_KEYS, takeOwn } from '../own/state.js';
import { myNet } from '../net-name.js';
import { reject, uuid } from './floor-context.js';
import { roundsOf } from './floor-state.js';

// 提示词和存档里不带的本地字段（草稿号、投递状态等）。
const LOCAL_FIELDS = ['id', 'createdAt', 'displayTime', 'deliveryState', 'visibility', 'markedForStory', 'origin', 'turnId', 'bubbleIndex', 'archived', 'imagePending', 'seenByPeer', 'storyTime', 'bondRequest'];
const REPLY_KINDS = new Set(['avatar', 'text', 'sticker', 'image', 'voice', 'transfer', 'redpacket', 'location', 'link', 'share', 'call', 'poke']);

export function createFloorTurn(floor, position, { view, toPhoneMessage }, chatPrompt, rich, bond) {
    const { ctx, host, kernel, bus, getSettings, subApi, getBaseState, clock, stickers, offsetMinutes, session, state, changed } = floor;
    const { scope, status, nativeGroup, aliasOf, timeAt } = position;
    const { promptFor, webFeeds, webShares } = chatPrompt;

    function inputFrom(s, payloads, useDraftIds) {
        const now = clock.now();
        const time = timeAt(s.rows, s.index, roundsOf(s.row)).text;
        return payloads.map((p, i) => {
            const body = storable(Object.fromEntries(Object.entries(p).filter(([k]) => !LOCAL_FIELDS.includes(k))));
            return {
                kind: 'text', ...body, id: useDraftIds ? p.id : uuid(), threadId: s.thread.id, from: 'me',
                speaker: host.getUserName?.() || '用户', threadName: s.thread.name, createdAt: now + i, displayTime: clockText(now, offsetMinutes),
                ...(time ? { storyTime: time } : {}),
                ...(s.group ? { visibility: 'group', threadName: s.thread.name } : {}),
            };
        });
    }
    function replyFrom(s, bubbles, history, innerVoice) {
        const now = clock.now();
        const time = timeAt(s.rows, s.index, roundsOf(s.row) + 1).text;
        const me = ctx.getComposedState(s.chatId).user;
        const messages = [];
        const patches = [];
        for (let bubble of bubbles) {
            const speaker = bubble.speaker ?? s.thread.name;
            if (bubble.kind === 'receipt') {
                const settled = settleByReply(history, bubble.action, speaker);
                if (!settled) continue;
                patches.push(settled.patch);
                bubble = { ...settled.payload, from: bubble.from };
            } else if (bubble.kind === 'retract') {
                const { text, ...rest } = bubble;
                bubble = { ...rest, kind: 'retracted', retracted: { by: bubble.from ?? s.thread.id, at: now + ctx.retractions.delay(), text, seenByUser: false } };
            } else if (!REPLY_KINDS.has(bubble.kind) || (bubble.kind === 'text' && !bubble.text?.trim())) continue;
            const { quoteKeyword, innerVoice: voice, ...payload } = bubble;
            const quoteId = quoteKeyword ? matchQuote([...history, ...messages.map(m => ({ ...m, deliveryState: 'sent' }))], quoteKeyword) : null;
            const hit = bubble.kind === 'sticker' && !bubble.words && stickers ? chatStickers(stickers, s.contact, history).resolve(bubble.sticker) : null;
            messages.push({
                ...storable(payload), ...(bubble.kind === 'poke' && myPat(me)), ...(quoteId ? { quoteId } : {}), ...(hit ? { stickerId: hit.stickerId } : {}),
                ...(innerVoice && voice ? { innerVoice: voice } : {}),
                id: uuid(), threadId: s.thread.id, from: bubble.from ?? 'peer', speaker, threadName: s.thread.name,
                ...(s.group ? { visibility: 'group', threadName: s.thread.name } : {}),
                createdAt: now + messages.length, displayTime: clockText(now, offsetMinutes), ...(time ? { storyTime: time } : {}),
            });
        }
        return { messages, patches };
    }

    async function perform(args, action, useDraftIds = false, application = null) {
        if (!kernel.isEnabled()) throw reject('请先打开 Live 总开关');
        const s = scope(args);
        if (!s && nativeGroup()) throw reject('同层手机暂不支持酒馆原生群聊');
        if (s?.group?.withUser === false) throw reject("请在偷窥入口查看");
        if (!s) throw reject(status().note || '当前剧情没有可用的角色正文楼');
        const { row, snapshot, index, thread } = s;
        if (state.gen) throw reject('正文正在生成，请等本层落定后再操作手机');
        const { note } = status();
        if (note) throw reject(note);
        if (snapshot?.floorIndex !== index) throw reject('只有当前剧情最新正文楼可以操作手机');
        if (state.pending) throw reject('本楼手机正在处理上一项操作');
        const last = lastFloorEntry(readFloor(row));
        if (action !== 'send' && (last?.type !== 'round' || last.id !== args.roundId || aliasOf(s, last.input?.[0]?.threadId) !== thread.id)) {
            throw reject('只能操作本楼最后一轮手机回复');
        }
        const controller = new AbortController();
        state.pending = controller;
        let optimistic = [], caught = false, sharedUrl = '';
        try {
            let operation;
            const extra = {};
            if (action === 'selectReply') {
                if (!last.replies.some(reply => reply.id === args.replyId)) throw reject('找不到这条候选回复');
                if (last.selectedReplyId === args.replyId) return view(args);
                operation = { type: action, roundId: last.id, replyId: args.replyId };
            } else {
                const text = typeof args.text === 'string' ? args.text.trim() : '';
                const payloads = Array.isArray(args.payloads) && args.payloads.length ? args.payloads : (text ? [{ kind: 'text', text }] : []);
                if (action === 'send' && !payloads.length) throw reject('请输入要发送的文字');
                const id = () => uuid();
                const roundId = action === 'send' ? id() : last.id;
                const beforeReply = action === 'regenerate' ? { floorIndex: index, roundId } : undefined;
                // 重抽时按当前状态取本轮输入，撤回过的不再带原文。
                const input = action === 'send' ? inputFrom(s, payloads, useDraftIds)
                    : session.read({ through: index, beforeReply, limit: 0 }).messages.filter(m => m.entryId === roundId);
                if (application) input[0].bondRequest = application;
                const request = input[0]?.bondRequest;
                const currentBond = s.group ? undefined : bond.read(s, index, session.read({ through: index, beforeReply, limit: 0 }).events).get(thread.id);
                if (action === 'send' && !request) operation = bond.refusal(s, input);
                if (!operation && action === 'send' && thread.id === s.mainThreadId) {
                    const initial = ctx.api.shouldPromptCardClean?.();
                    const preparing = ctx.api.prepareFirstCardMessage?.(initial?.contactId, { waitOnly: true });
                    if (preparing) await preparing;
                    controller.signal.throwIfAborted();
                    if (host.getChatId?.() !== s.chatId) throw reject('当前正文已切换，草稿仍在');
                }
                if (!operation) {
                    const bondOptions = s.group ? {} : floorBondPrompt(getSettings(), currentBond, request);
                    const feeds = bondOptions.bondTask ? [] : webFeeds(s, input, controller.signal);
                    let { prompt, social, firstSend, caught: found } = promptFor(s, input, beforeReply, [], feeds, bondOptions);
                    // 用户自己定的每次上限只管减旧内容，人设长得减不下来也照发。
                    if ((ctx.budgetTokens > 0 && prompt.meta.overBudget) || input.some(m => m.kind !== 'retracted' && !prompt.includedUserMsgIds.includes(m.id))) {
                        throw reject('当前输入超出手机提示词预算，请缩短后再发送');
                    }
                    const hint = thread.id === s.mainThreadId ? ctx.api.shouldPromptCardClean?.() : null;
                    if (firstSend && hint?.requiresClean && (hint.kind === 'world' || Math.max(hint.estRawTokens, prompt.meta.tokens) > CARD_TOKEN_LIMIT)) {
                        throw new LiveError('rejected', '首轮请先整理设定，写好的话会保留。', {
                            detail: { type: 'card-clean', chatId: s.chatId, tokens: prompt.meta.tokens, kind: hint.kind },
                        });
                    }
                    if (action === 'send') {
                        optimistic = input;
                        if (useDraftIds) state.sending = new Set(input.map(m => m.id));
                        for (const message of input) bus.emit('message:queued', { threadId: thread.id, message: toPhoneMessage(message, s) });
                    }
                    const visionPatches = [];
                    const links = input.some(m => ctx.links.linkOf(m)) ? await Promise.all(input.map(m => ctx.links.read(m, controller.signal))) : [];
                    controller.signal.throwIfAborted();
                    if (links.some(Boolean)) {
                        input.forEach((message, i) => {
                            if (!links[i]) return;
                            message.linkCard = links[i]; // 新发的随输入一起存；重抽的跟着新候选存
                            if (action !== 'send') visionPatches.push({ id: message.id, set: { linkCard: links[i] } });
                            else bus.emit('message:queued', { threadId: thread.id, message: toPhoneMessage(message, s) });
                        });
                        const rebuild = () => ({ prompt, social, caught: found } = promptFor(s, input, beforeReply, visionPatches, feeds, bondOptions));
                        rebuild();
                        if ((ctx.budgetTokens > 0 && prompt.meta.overBudget) || links.some((card, i) => card && !prompt.includedUserMsgIds.includes(input[i].id))) {
                            for (const card of links) if (card) delete card.text; // 装不下就不带网页正文，话照发
                            rebuild();
                        }
                    }
                    caught = action === 'send' && found && prompt.meta.blocks.some(block => block.id === 'peek_notice' && !block.empty);
                    bus.emit('message:typing', { threadId: thread.id, typing: true });
                    const seePictures = prompt.imageCandidates.length && getSettings().api.modelImages.enabled;
                    const result = await subApi.request({ messages: prompt.messages, ...(seePictures && { prepareMessages: async route => withInputImages({
                        ...route, prompt, settings: getSettings().api.modelImages, read: host.readModelImage?.bind(host),
                        rebuild: () => promptFor(s, input, beforeReply, visionPatches, feeds, bondOptions).prompt,
                        async caption(msgId, signal) {
                            const message = input.find(m => m.id === msgId);
                            const vision = message.vision ? null : await rich.caption(message, signal);
                            if (!vision) return;
                            message.vision = vision; // 新发的随输入一起存；重抽的跟着新候选存
                            if (action !== 'send') visionPatches.push({ id: msgId, set: { vision } });
                        },
                    }) }), maxTokens: ctx.maxTokens, signal: controller.signal });
                    controller.signal.throwIfAborted();
                    await floor.plot.extract(prompt,result,extra,controller.signal);
                    const history = session.read({ through: index, beforeReply }).messages.filter(m => aliasOf(s, m.threadId) === thread.id).map(m => toPhoneMessage(m, s));
                    const prior = action === 'send' ? [...history, ...input.map(m => toPhoneMessage(m, s))] : history;
                    const names = stickers ? chatStickers(stickers, s.contact, prior).knownNames() : [];
                    const relationship = s.group ? null : floorBondReply(result.text, {
                        bond: currentBond, request, settings: getSettings(), storyAt: bond.storyAt(s, index), id, now: clock.now(),
                    });
                    const groupResult = s.group ? splitFeed(stripThinking(result.text)) : null;
                    const parsed = s.group ? parseGroupReply(groupResult.text, prompt.group, getBaseState(s.chatId).contacts, names, [prompt.meta.userLabel, myNet(getBaseState(s.chatId))])
                        : (s.contact?.bilingual ? withTranslations : same => same)(parseReply(relationship.text, { speaker: s.contact?.name, stickers: names, innerVoice: prompt.meta.innerVoiceRuleTokens > 0 }));
                    const swapped = webShares(dropEchoes(parsed.bubbles, prior, input.map(m => m.id)), feeds), bubbles = swapped.bubbles;
                    sharedUrl = swapped.sharedUrl;
                    const ready = await resolveFloorFaces(ctx, prompt, bubbles, thread, prior);
                    controller.signal.throwIfAborted();
                    const { messages, patches } = replyFrom(s, ready, prior, prompt.meta.innerVoiceRuleTokens > 0);
                    const ignoredAvatar = !messages.length && bubbles.some(item => item.kind === 'avatarChoice');
                    const now = ctx.getComposedState(s.chatId), before = prompt.faceContext.contacts;
                    // 开关按现在的算；内容按回复之前的比，重抽才不会漏记
                    const people = Object.fromEntries(Object.entries(before).map(([key, c]) => [key, { ...c, ...Object.fromEntries(OWN_KEYS.map(own => [own + 'Auto', now.contacts[key]?.[own + 'Auto']])) }]));
                    const changes = takeOwn(parsed.own, people, thread.id, clock.now());
                    if (!messages.length && !relationship?.delta && !ignoredAvatar && !parsed.own) throw reject('角色没有返回可用的文字消息');
                    const notes = prompt.meta.blocks.some(b => b.id === 'notebook_rules' && !b.empty)
                        ? parsed?.notes?.map(note => ({ ...note, recordId: id() })) : null;
                    const events = candidateEvents(parsed.candidates, {
                        thread, group: s.group, sourceMsgId: input.at(-1)?.id ?? '', now: clock.now(),
                        storyTime: messages[0]?.storyTime,
                    });
                    for (const change of changes) events.push({ id: id(), own: { ...change, at: clock.now() } });
                    if (relationship?.delta) events.push({ id: id(), threadId: thread.id, bond: relationship.delta });
                    if (notes?.length) events.push({ id: id(), threadId: thread.id, memory: { notes, at: clock.now() } });
                    if (getSettings().feed.enabled && prompt.meta.blocks.some(b => b.id === 'feed_rules' && !b.empty)) {
                        const lines = groupResult?.lines ?? parsed?.feed ?? [];
                        if (lines.length) events.push(...chatFeedEvents(social, lines, {
                            rows: s.rows, threadId: thread.id, lead: s.mainThreadId, userName: host.getUserName?.() || '用户', netName: myNet(now),
                            limits: getSettings().feed, actionIds: prompt.meta.feedActionIds, at: clock.now(), storyTime: messages[0]?.storyTime,
                        }));
                    }
                    const sent = buildRoundRecord({ id: roundId, at: clock.now(), meta: prompt.meta, usage: result.usage, reply: result.text,
                        notebook: ctx.getComposedState(s.chatId).threads[thread.id]?.notebook });
                    const reply = { id: id(), messages, ...((ignoredAvatar || parsed.own && !messages.length) && { ignoredAvatar: true }), ...(events.length && { events }), ...(sent && { sent }) };
                    if (visionPatches.length || patches.length) reply.patches = [...visionPatches, ...patches];
                    operation = action === 'send'
                        ? { type: 'round', entry: { id: roundId, input, replies: [reply] } }
                        : { type: 'addReply', roundId, reply };
                }
            }
            if (s.group && (operation.entry?.input || operation.reply)) {
                const ids = s.group.participantIds;
                const names = ids.map(id => getBaseState(s.chatId).contacts[id]?.name || '成员');
                for (const m of [...(operation.entry?.input ?? []),...(operation.reply ?? operation.entry.replies[0]).messages]) {
                    m.plotMembers = [...ids];
                    m.plotRoster = (s.group.withUser === false ? '用户不在群内｜' : '含用户｜') + names.join('、');
                }
            }
            floor.plot.prepare(s,operation,extra);
            const result = await session.commit(snapshot, operation);
            if (!result.ok) {
                if (result.reason === 'backup-failed') throw reject('首次同层备份失败，原摘要已保留');
                if (result.reason === 'save-failed') throw reject('手机记录保存失败，原回复已保留，请核对存档后再试');
                throw reject('当前聊天、楼层或候选已变化，请刷新后重试');
            }
            changed();
            if (sharedUrl) await ctx.search.markShared(sharedUrl).catch(() => {});
            for (const m of operation.entry?.input ?? operation.entry?.messages ?? []) bus.emit('message:added', { threadId: thread.id, msgId: m.id });
            for (const m of operation.entry?.replies?.[0]?.messages ?? operation.reply?.messages ?? []) {
                if (m.kind === 'retracted') ctx.retractions.show(thread.id, m.id, m.retracted.at);
                bus.emit('message:added', { threadId: thread.id, msgId: m.id, ...(operation.reply && { again: true }) });
            }
            if (action === 'send' && operation.entry?.replies?.length) floor.plot.committed(extra);
            if (caught) bus.emit('feats:did', { act: 'caught' });
            return view(args);
        } catch (error) {
            if (optimistic.length) state.sending = new Set(); // 先认回草稿，再通知界面重画
            const failure = controller.signal.aborted ? reject('当前聊天、楼层、候选或开关已变化，操作已结束') : error;
            if (optimistic.length) bus.emit('turn:status', { threadId: thread.id, status: 'failed', error: { kind: failure.kind ?? 'unknown', message: failure.message } });
            throw failure;
        } finally {
            if (state.pending === controller) state.pending = null;
            if (optimistic.length) state.sending = new Set();
            bus.emit('message:typing', { threadId: thread.id, typing: false });
        }
    }

    return { perform };
}
