import { estimateTokens as cost } from '../../memory/request.js';
import { describeTranscript } from '../../memory/message-format.js';
import { project, limits } from '../../memory/plot/replay.js';
import { knownMessage } from '../bond/state.js';
import { cardMaterial } from '../../memory/card-import.js';
import { resolveContactProfile } from '../../memory/card-cleaner.js';
import { readStorySummaries } from '../../memory/context-reader.js';
import { dossierFor, groupDossier } from '../../memory/dossier-source.js';
import { normalizeStoryHistory } from '../../storage/basics.js';
import { memberFile } from '../life-groups.js';
import { floorMemory } from '../../memory/floor-record.js';
import { buildChatMessages } from '../../memory/prompt-builder.js';
import { renderTemplate, resolvePrompt } from '../../memory/prompts.js';
import { buildWebShare } from '../../memory/share-protocol.js';
import { searchAllowed, siteInfo } from '../../media/search.js';
import { safeHttpUrl } from '../../media/sanitize.js';
import { pendingPeek } from '../floor-peek.js';
import { applyAgreements, promptAgreements } from '../floor-agreements.js';
import { stripThinking } from '../../memory/line-protocol.js';
import { floorFaces } from '../avatar/floor.js';
import { floorOwn } from '../own/floor.js';
import { ownPrompt } from '../own/state.js';
import { chatStickers } from '../../stickers/sent.js';
import { choicesFor } from '../avatar/choices.js';
import { groupRoster } from '../floor-groups.js';
import { roundsOf } from './floor-state.js';
import { floorWatchNotice } from '../eavesdrop/floor.js';

export function createFloorChatPrompt(floor, position, { toPhoneMessage }, feed) {
    const { ctx, host, getSettings, getBaseState, clock, stickers, session } = floor;
    const { aliasOf, idsAt, groupsAt, storyAt, timeAt } = position;

    // 表情清单是随机抽的。同一轮之前固定下来，用户确认过的 token 数才对得上。
    let sampled = { key: '', names: [] };
    function stickerNames(s, messages) {
        const key = JSON.stringify([s.chatId, s.index, s.row.swipe_id, roundsOf(s.row), s.thread.id]);
        if (sampled.key !== key) sampled = { key, names: stickers?.sample?.(s.contact ?? null) ?? [] };
        return stickers ? chatStickers(stickers, s.contact, messages).sample(sampled.names) : sampled.names;
    }

    function promptFor(s, input, beforeReply, visionPatches = [], feedCandidates = [], bondOptions = {}) {
        const { raw, thread, home, chatId, index, rows } = s;
        const settings = getSettings();
        const replay = session.read({
            through: index, beforeReply, limit: settings.rules.phoneHistoryLimit,
            visible: m => aliasOf(s, m.threadId) === thread.id && m.visibility !== 'internal',
        });
        const inputIds = new Set(input.map(m => m.id));
        const plot = project(rows.slice(0,index+1),host.getUserName?.(),beforeReply);
        const config = limits(settings.rules.plot);
        const first = plot.all.at(-config.floors)?.index ?? 0;
        const readers = s.group?.participantIds ?? [thread.id];
        const tail = new Set(plot.all.flatMap(f => f.tail.map(l => l.message)));
        const recent = m => config.floors && config.recent && (m.floorIndex >= first || tail.has(m.id))
            && (!m.plotMembers || readers.every(id => m.plotMembers.includes(id)));
        let room = config.recent, reserve = config.total;
        const originals = new Set(replay.originals.map(m => m.id));
        const pool = replay.messages.filter(m => !inputIds.has(m.id) && recent(m) && knownMessage(m)
            && aliasOf(s,m.threadId) === thread.id && m.visibility !== 'internal' && (originals.has(m.id) || tail.has(m.id)));
        const keep = new Set();
        for (const m of [...pool].reverse().sort((a,b) => Number(tail.has(b.id))-Number(tail.has(a.id)))) {
            const size = cost((m.speaker || '') + '：' + describeTranscript(m));
            if (reserve < size || !tail.has(m.id) && room < size) continue;
            reserve -= size;
            room -= size;
            keep.add(m.id);
        }
        const history = pool.filter(m => keep.has(m.id));
        const hotMessages = [...history,...input]
            .map(({ innerVoice, ...bubble }) => ({
                ...bubble, threadId: thread.id,
                ...(settings.api.modelImages.enabled && bubble.kind === 'image' && bubble.src && inputIds.has(bubble.id) && { imagePending: true }),
                ...visionPatches.find(p => p.id === bubble.id)?.set,
            }));
        const saved = Object.values(getBaseState(chatId).contacts).find(c =>
            c.id === thread.id || (thread.id === s.mainThreadId && home?.avatar && c.homeChat?.avatar === home.avatar && String(c.homeChat?.chatId) === String(chatId)));
        const base = getBaseState(chatId);
        const { contacts, hiddenCardIds } = ctx.getComposedState(chatId);
        // 建群之后才认成卡名的成员，界面上已经不在群里，也不交给模型。
        const group = s.group && { ...s.group, participantIds: s.group.participantIds.filter(id => !hiddenCardIds?.has(id)) };
        const imported = cardMaterial(base.appData?.cardImport);
        const cardImport = !s.group && thread.id === s.mainThreadId && raw && imported?.avatar === raw.avatar
            && imported.name === raw.charName ? imported : null;
        const cardPersona = raw?.fields?.map(f => stripThinking(f.content)).filter(Boolean).join('\n') ?? '';
        const ownPersona = c => resolveContactProfile({ profileDeck: c.profileDeck, personaCard: c.id === s.mainThreadId ? cardPersona : stripThinking(c.personaCard ?? '') }).persona;
        // 小号：人还是那个人，人设取正主的，另说明用户知不知道
        const personaOf = c => {
            const owner = contacts[c.altOf], real = owner?.name || c.altReal;
            if (!real) return ownPersona(c);
            const note = renderTemplate(resolvePrompt(c.altKnown ? 'story_alt_known' : 'story_alt_hidden', settings).text, { handle: c.name, real });
            return [note, owner && ownPersona(owner).replace(/\{\{char\}\}/gi, real), ownPersona(c)].filter(Boolean).join('\n');
        };
        const userLabel = host.getUserName?.() || '用户';
        // 小号的关系和经历也取正主的。能出现在这一楼手机里的人都属于这个正文。
        const dossierOf = c => dossierFor(base, contacts[c.altOf] ?? c, { here: true });
        const dossiers = new Map((group?.participantIds ?? []).filter(id => contacts[id]).map(id => [id, dossierOf(contacts[id])]));
        const dossier = group ? groupDossier(base, [...dossiers.keys()].map(id => ({ contact: contacts[contacts[id].altOf] ?? contacts[id], name: contacts[id].name, dossier: dossiers.get(id) })), settings)
            : dossierOf(saved ?? contacts[thread.id] ?? { id: thread.id, name: thread.name, cardAvatar: raw?.avatar ?? '', homeChat: home });
        const personaCard = group ? groupRoster(group, contacts, c => memberFile(c, { settings, userLabel, persona: personaOf(c), dossier: dossiers.get(c.id),
            relation: floorMemory(replay, [c.id, ...(c.id === s.mainThreadId ? [s.dmId] : [])]).relationNow?.text }))
            : thread.id === s.mainThreadId ? cardPersona : personaOf(saved ?? {});
        // 群聊带上每位成员的私聊，私聊带上 TA 在的群：都从这条剧情路径上取，回退、换候选自然跟着变。
        const roomsAt = groupsAt(index);
        const talk = (id, visibility) => replay.messages.filter(m => recent(m) && knownMessage(m) && aliasOf(s, m.threadId) === id && (m.visibility === 'group') === (visibility === 'group')
            && m.visibility !== 'internal').map(({ innerVoice, ...m }) => ({ ...m, speaker: m.speaker || contacts[m.from]?.name }));
        const around = group ? group.participantIds.filter(id => contacts[id]).map(id => ({ id, kind: 'dm', hotMessages: talk(id, 'private') }))
            : Object.values(roomsAt).filter(room => room.participantIds.includes(thread.id)).map(room => ({ ...room, hotMessages: talk(room.id, 'group') }));
        const metadata = host.getChatMetadata?.(chatId);
        const story = storyAt(rows, index, { ...settings.rules.storyHistory, chatId, summaryMetadata: metadata });
        // 历史大总结可能混有不可拆分的手机内容。只给角色安全的正文素材。
        const withoutPhone = text => String(text ?? '').replace(/^\s*phone\d*\s*[:：].*$/gim, '').replace(/<(phone_summary|phone\d*|live\d+)>[\s\S]*?(?:<\/\1>|$)/gi, '').replace(/【[^【】@]{1,40}@[^】]*】|<!--\s*(?:手机名片|手机关系)[^\n]*?-->/g, '');
        const mega = withoutPhone(readStorySummaries(rows.slice(0, index + 1), metadata, chatId, Infinity, host.cleanStory));
        const safeStory = {
            megaTail: mega.trim().slice(-normalizeStoryHistory(settings.rules.storyHistory).maxHistoryChars),
            time: timeAt(rows, index).text,
            recent: story.recent.map(({ fm: { phone, ...fm }, ...item }) => ({ ...item, fm })),
            chatHistory: story.chatHistory.map(item => ({ ...item, text: withoutPhone(item.text) })),
        };
        // 重抽时只去掉被替换回复的候选；用户对更早约定的操作照常生效。
        const path = session.read({ through: index, limit: 0 }).events.filter(e =>
            !(beforeReply && e.floorIndex === index && e.roundId === beforeReply.roundId && e.replyId));
        const agreements = promptAgreements(applyAgreements(path, tid => aliasOf(s, tid)).list,
            thread.id, roomsAt);
        // 动态和气泡共用一次请求。重抽使用原来的轮次和回复前的动态快照。
        const turnIds = new Set(replay.messages.filter(m => m.roundId).map(m => m.roundId));
        const social = { feed: feed.view(path, chatId), contacts, hiddenCardIds, threads: { [thread.id]: thread } };
        const peeked = pendingPeek(replay, thread.id, settings, clock.now());
        const ids = idsAt(s, index);
        const faces = floorOwn(floorFaces(base, replay, s, aliasOf, ids), replay, s, aliasOf, ids);
        const own = ownPrompt(settings, faces.contacts, group?.participantIds ?? [thread.id], clock.now(), group?.withUser === false ? null : { user: base.user, name: host.getUserName?.() },
            [...replay.messages.filter(m => aliasOf(s, m.threadId) === thread.id), ...(!beforeReply ? input : [])]);
        const avatarChoices = choicesFor(faces, thread.id, clock.now(), hotMessages, group);
        const prompt = buildChatMessages({
            settings, ...bondOptions, floorPhone: true, allowSearch: feedCandidates.length > 0, feedCandidates, feedState: social, feedRound: turnIds.size + (beforeReply ? 0 : 1),
            avatarChoices, can: own.can, nowNote: own.note,
            chatState: {
                worldMode: 'story_attached',
                agreements,
                contacts: { ...(group && Object.fromEntries(group.participantIds.filter(id => contacts[id]).map(id => [id, { id, name: contacts[id].name }]))),
                    [thread.id]: { ...thread, personaCard, dossier, profileDeck: group ? null : saved?.profileDeck } }, // 成员的卡组已经各自拼进 personaCard
                threads: { ...Object.fromEntries(around.map(item => [item.id, item])), [thread.id]: { id: thread.id, kind: thread.kind, hotMessages, ...(group && { participantIds: group.participantIds }),
                    ...(!s.group && floorMemory(replay, [thread.id, ...(thread.id === s.mainThreadId ? [s.dmId] : [])])) } },
            },
            cardImport, contactId: thread.id, userBatchIds: input.map(m => m.id), story: safeStory,
            stickers: stickerNames(s, hotMessages),
            quotePool: replay.messages.filter(m => knownMessage(m) && aliasOf(s, m.threadId) === thread.id).map(m => toPhoneMessage(m, s)),
            now: clock.now(), userName: host.getUserName?.(), tavernPersona: host.getUserPersona?.(),
            budget: ctx.budgetTokens, offsetMinutes: ctx.offsetMinutes,
            ...(s.group ? { groupTask: { name: s.group.name, roster: groupRoster(group, contacts, () => '') } } : {}),
            peekNotice: [peeked.text, floorWatchNotice(replay, { settings, group, threadId: thread.id, rooms: roomsAt, contacts, aliasOf: id => aliasOf(s,id), input })].filter(Boolean).join("\n"),
        });
        const facts = plot.parts.filter(p => p.text && p.floor.lines.slice(p.start,p.end).every(l =>
            l.thread === thread.id && readers.every(id => l.readers.includes(id))));
        let memory = '';
        for (const p of facts.reverse()) {
            const next = p.text + '\n' + memory;
            if (cost(next) > Math.min(config.long,reserve) || ctx.budgetTokens > 0 && cost(next) + prompt.meta.tokens > ctx.budgetTokens) break;
            memory = next;
        }
        if (memory) {
            const content = '本会话已知纪事\n' + memory;
            prompt.messages.unshift({role:'system',content});
            prompt.meta.tokens += cost(content);
        }
        if (!beforeReply && !bondOptions.bondTask) floor.plot.attach(s,prompt);
        prompt.avatarChoices = avatarChoices;
        prompt.faceContext = faces;
        prompt.group = group;
        return { prompt, social, caught: peeked.caught, firstSend: !replay.messages.some(m => m.roundId && m.from === 'me' && aliasOf(s, m.threadId) === thread.id) };
    }

    /** 「逛」：给本轮挑几条真实网页；群聊、没开总开关或这个人单独关了就没有。 */
    function webFeeds(s, input, signal) {
        const contact = getBaseState(s.chatId).contacts[s.thread.id] ?? s.contact ?? {};
        if (s.group || !ctx.search || !searchAllowed({ settings: getSettings(), contact })) return [];
        const recent = session.read({ through: s.index, limit: 0 }).messages.filter(m => knownMessage(m) && aliasOf(s, m.threadId) === s.thread.id).slice(-4);
        const text = [...recent, ...input].filter(m => m.kind !== 'retracted').map(m => m.text ?? '').join(' ');
        const picked = ctx.search.pickCandidates({ text, persona: `${contact.personaCard ?? ''} ${contact.chatVoice ?? ''}` });
        ctx.search.refreshDue({ signal }).catch(() => {}); // 不等它，下一轮用上
        return picked;
    }
    /** 「转发 F1」换成真实链接；只认本轮给过的编号，一轮一条。 */
    function webShares(list, feeds) {
        let sharedUrl = '';
        const bubbles = list.flatMap(bubble => {
            if (bubble.kind !== 'forward') return [bubble];
            const hit = feeds.find(c => c.ref === bubble.ref);
            const url = hit && !sharedUrl ? safeHttpUrl(hit.url) : '';
            if (!url) return [];
            sharedUrl = url;
            return [{ kind: 'share', share: buildWebShare(siteInfo(url), hit, url) }];
        });
        return { bubbles, sharedUrl };
    }

    return { promptFor, webFeeds, webShares };
}
