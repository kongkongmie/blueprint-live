// 和一位联系人的专门场景：对戏、长文、打电话、一起待着、回信、出门、交换日记、心声卡片。各有一份词条顺序，资料来源和私聊同一套。
// 调用方只交剥过心声的内容，这里不碰原文。
import { callLines } from './call-format.js';
import { matchLocalCardBook } from './card-book.js';
import { selectVisibleContext } from '../core/visibility.js';
import { resolveContactProfile } from './card-cleaner.js';
import { dossierFor, ownStory } from './dossier-source.js';
import { groupRecent } from './group-recent.js';
import { recentPhoneMessages, offlinePhoneLine, messageLine } from './message-format.js';
import { knownText, noteLines, personaOf, rankNotes, RECALL_LIMIT } from './notebook.js';
import { agreementLine } from './prompt-builder.js';
import { describeBlock } from './prompt-layout.js';
import { personLevel } from './person-level.js';
import { labeled, promptLabel, talkAmount } from './prompts.js';
import { stripThinking } from './output-protocol.js';
import { assembleRequest } from './request.js';
import { STAY_KINDS } from './stay-format.js';

const NOVEL_CHARS = 300; // 对戏里带出更早的长文，没有摘要时取多少字
const CALL_LINES = 120;
const STAY_LINES = { 15: 10, 25: 14, 45: 18, 60: 21 };
const STAY_SHARE = { less: 0.6, normal: 0.8 };
const WHEN = { letter: '收到信、写回信的这天：', trip: '出门的时候：', diary: 'TA 写日记的这会儿：', heart: '现在：', call: '现在：', stay: '现在：', stage: '', novel: '' };
const PAST = { letter: 'pastLetters', trip: 'pastTrips', diary: 'pastDiary' };
const VOICE = { call: 'life_call_voice', stay: 'life_stay_voice', letter: 'mail_voice', trip: 'mail_voice', diary: 'mail_voice', heart: 'heart_voice' };
const clip = (text, max) => text.length > max ? '…' + text.slice(-max) : text;

import { bondRelationship } from './bond-context.js';

/**
 * rounds：[{ kind:'novel'|'stage', user, reply, capsule }]，本次见面从早到晚，长文和对戏排在一起。digest：更早那些轮压成的总结。input：用户这一段。
 * 打电话时 rounds 是逐句的 { who, text }，input 是 dial / answer / say / listen。
 * 心声卡片可带 story（正文进展）和 whenText（剧情时间）。
 * 一起待着时 stay = { what, goal, minutes }，没有 rounds，input 是用户要弄完的事。中途打字时再加 stay.reply = { minute, plan, doing, said, texts }。写信、出门、日记时 mail = { past:[行], vars }。心声不带以前写过的：那些只给用户看。
 * budget 只在调用方显式给正数时裁剪，先减旧段落，再减小结和补充设定，然后是总览、世界观与关系、经历；人设和 IF 设定保留。
 */
export function buildStageMessages({ settings, chatState, contactId, rounds = [], digest = '', input, bondTask, generatedInput = false, clockInfo, now, offsetMinutes,
    userLabel, tavernPersona, featurePersona, storyOpening, place, intent, sky, mode = "stage", length = 800, budget: given = null, mail = {}, stay = null, story = null, whenText = '' }) {
    const budget = given > 0 ? given : settings.rules?.sendBudget ?? 0;
    const visible = selectVisibleContext(chatState, { kind: 'dm', contactId });
    const contact = visible.contacts[contactId];
    if (!contact) throw new Error('找不到联系人 ' + contactId);
    const thread = visible.threads[contactId];
    const charName = contact.name;
    const relationship = !bondTask && ['stage', 'novel', 'letter'].includes(mode) ? bondRelationship(chatState.threads[contactId]?.bond, charName) : '';
    const novel = mode === 'novel', call = mode === 'call', line = call || mode === 'stay'; // line：隔着手机连着，还没见面
    const mailing = mode === 'heart' || Object.hasOwn(PAST, mode); // 一次写完，没有来回
    const phoneLimit = bondTask ? 12 : mailing ? 24 : line ? 16 : 8;

    const when = bondTask ? '' : WHEN[mode] || promptLabel(settings, 'storyStart');
    const deck = resolveContactProfile(contact), dossier = contact.dossier ?? dossierFor(chatState, contact);
    const recentPhone = recentPhoneMessages(thread, phoneLimit, { excludeDiary: mode === 'diary' });
    const earlierMeets = (thread?.hotMessages ?? []).filter(m => m.capsule?.text).slice(-12);
    const extras = [...deck.loreEntries, ...deck.customCards, ...matchLocalCardBook(settings, contact.cardAvatar,
        line ? [...[...recentPhone, ...rounds].slice(-12).map(r => r.text ?? ''), input ?? ''] : [...rounds.slice(-4).flatMap(r => [r.user, r.reply]), input])];
    const notes = rankNotes(thread?.notebook, [call ? rounds.slice(-6).map(r => r.text).join('\n') : input, ...recentPhone.map(m => stripThinking(m.text))].join('\n'), RECALL_LIMIT,
        { now, options: settings.notebook });
    const agreements = visible.agreements.filter(a => a.state === 'active').slice(-6);
    const summaries = visible.softSummaries.filter(s => (s.at ?? s.createdAt ?? 0) >= (thread?.lifeMeetLastAt ?? 0));
    const limits = { verbatim: call ? CALL_LINES : rounds.length, earlier: 20, summaries: 3, extras: extras.length, cast: true, world: true, own: true, phone: phoneLimit, meets: 12, notes: notes.length };
    const ctx = { mode: chatState.worldMode, now, storyNowText: '', offsetMinutes };
    const list = (title, items) => items.length ? [title, ...items.map(item => '- ' + item)].filter(Boolean).join('\n') : '';
    const last = (items, n) => n > 0 ? items.slice(-n) : [];
    const wrap = (id, content) => tpl => content && tpl(id, { content });
    const render = {
        identity: tpl => tpl(describeBlock({ id: 'identity' }, mode).template),
        persona: () => labeled(settings, 'persona', featurePersona || deck.persona.trim()),
        world: () => limits.world && labeled(settings, 'world', dossier.world),
        history: () => limits.world && labeled(settings, 'history', dossier.prior),
        relations: () => limits.world && labeled(settings, 'relations', dossier.relations, '\n'),
        cast: tpl => limits.cast && dossier.cast && tpl('cast', { content: dossier.cast }),
        with_user: tpl => limits.own && ownStory(dossier) && tpl('with_user', { content: ownStory(dossier) }),
        if_setting: wrap('if_setting', dossier.ifSetting),
        extras: () => extras.slice(0, limits.extras).map(c => labeled(settings, 'extra', c.content, '', { title: c.title || '未命名' })).join('\n'),
        voice: bondTask ? () => labeled(settings, 'voice', contact.chatVoice) : wrap(VOICE[mode] ?? 'life_stage_voice', String(contact.chatVoice ?? '').trim()),
        agreements: () => agreements.length && [promptLabel(settings, 'agreements'), ...agreements.map(a => agreementLine(a, ctx))].filter(Boolean).join('\n'),
        soft_summaries: () => list(promptLabel(settings, 'stageSummaries'), last(summaries, limits.summaries).map(s => s.diaryText).filter(Boolean)),
        group_recent: () => groupRecent({ visible, contacts: chatState.contacts, contactId, settings, now, userLabel }).text,
        user_persona: wrap('user_persona', chatState.user?.personaEnabled === false ? '' : personaOf(chatState.user, contact, tavernPersona)),
        relation_now: tpl => [relationship && tpl('bond_context', { relationship }), thread?.relationNow?.text && tpl('relation_now', { content: thread.relationNow.text }),
            contact.relationships?.toUser && labeled(settings, 'toUser', contact.relationships.toUser)].filter(Boolean).join('\n'),
        c_knows_u: wrap('c_knows_u', knownText(thread)),
        notebook_recall: tpl => limits.notes > 0 && notes.length && tpl('notebook_recall', { content: noteLines(notes.slice(0, limits.notes)) }),
        story_opening: () => storyOpening,
        mega_summary: () => labeled(settings, 'megaSummary', story?.megaTail),
        story_recent: () => list(promptLabel(settings, 'storyRecent'), (story?.recent ?? []).slice(0, 6).reverse().map(({ fm }) => [fm.time, fm.plot || fm.scene].filter(Boolean).join('｜'))),
        past: () => mail.past?.length && [promptLabel(settings, PAST[mode]), ...mail.past].filter(Boolean).join('\n'),
        recent_phone: () => !line && !mailing
            ? list(promptLabel(settings, 'recentPhone'), last(recentPhone, limits.phone).map(m => offlinePhoneLine(m, charName, userLabel)).filter(Boolean))
            : list(promptLabel(settings, call ? 'beforeCall' : line ? 'beforeStay' : 'transcript'), [
                ...(mailing ? last(earlierMeets, Math.min(3, limits.meets)).map(m => promptLabel(settings, 'earlierPlot') + m.capsule.text) : []),
                ...last(recentPhone, limits.phone).map(m => messageLine(m, charName, userLabel))]),
        chronicles: () => list(promptLabel(settings, 'chronicles'), last(visible.chronicles, limits.summaries).map(c => c.text).filter(Boolean)),
        now: () => labeled(settings, 'now', [clockInfo && `${when}${[clockInfo.displayDate, clockInfo.weekday + clockInfo.period, clockInfo.clock].filter(Boolean).join(' ')}`,
            whenText && when + whenText,
            (line || chatState.away?.[contactId]) && mode !== 'letter' && contact.doing && labeled(settings, 'doing', contact.doing),
            line && contact.presence === 'asleep' && 'TA 这个钟点多半睡着了。',
            place && labeled(settings, 'place', place), sky && labeled(settings, 'weather', sky)].filter(Boolean).join('\n'), '\n'),
        transcript: bondTask ? () => '' : transcript,
        task: tpl => tpl(stay?.reply ? 'life_stay_reply' : describeBlock({ id: 'task' }, mode).template, { length: '约 ' + length + ' 字', ...mail.vars, ...(stay && stayVars(tpl)),
            amount: novel || ['heart', 'stage'].includes(mode) ? '' : stay?.reply ? '' : talkAmount(settings, mode, chatState.contacts, contactId, { count: stay && stayCount() }) }),
        input: () => bondTask && !input ? promptLabel(settings, 'taskStart')
            : [labeled(settings, 'intent', intent), promptLabel(settings, 'signalOpen'), signal(), promptLabel(settings, 'signalClose')].filter(Boolean).join('\n'),
    };
    const mine = `【${userLabel}】\n`;

    const stayVars = tpl => ({ what: { sleep: '准备睡觉', any: '自己待一会儿' }[stay.what] ?? STAY_KINDS[stay.what], minutes: stay.minutes,
        mood: tpl(stay.what === 'sleep' ? 'life_stay_sleep' : 'life_stay_mood'), ...(stay.reply && replyVars(stay.reply)) });
    const replyVars = ({ minute, plan, doing, said }) => ({ minute, doing: doing || '没写', goal: stay.goal ? `，想弄完「${stay.goal}」` : '',
        plan: plan.map(row => `第${row.minute}分钟 ${row.text}`).join('\n') || '各做各的', said: callLines(said, { charName, userLabel }).join('\n') || '还没开口' });
    const stayCount = () => Math.round((STAY_LINES[stay.minutes] ?? 14) * (STAY_SHARE[personLevel(chatState.contacts, contactId, 'talkAmount') || settings.rules.promptProfile.amount] ?? 1) * (stay.what === 'sleep' ? 0.7 : 1));

    // 电话里 TA 说完之后、还没回应的那几句才算最新信号。
    const cues = { dial: `（${userLabel}打来电话，手机在响）`, answer: `（${charName}打给${userLabel}，对方接起来了）`, listen: `（${userLabel}没出声，在听）` };
    const spoken = !call || cues[input] ? 0 : rounds.length - 1 - rounds.findLastIndex(r => r.who !== 'me');
    const names = { charName, userLabel };
    function signal() {
        if (call) return cues[input] ?? callLines(last(rounds, spoken), names).join('\n');
        if (stay?.reply) return callLines(stay.reply.texts.map(text => ({ who: 'me', text })), names).join('\n');
        if (stay) return `（${userLabel}把手机立好，连上了线。接下来 ${stay.minutes} 分钟：${STAY_KINDS[stay.what]}${stay.goal ? `，想弄完「${stay.goal}」` : ''}）`;
        if (mode === 'heart') return `（${userLabel}不在旁边，${charName}一个人想着。）`;
        return mailing || generatedInput ? input : mine + input;
    }

    function transcript() {
        const met = last(earlierMeets, limits.meets).map(m => promptLabel(settings, 'earlierPlot') + m.capsule.text);
        if (stay) return met.join('\n');
        if (call) {
            const past = rounds.slice(0, rounds.length - spoken);
            return [promptLabel(settings, 'calling'), ...met, ...(past.length ? callLines(last(past, limits.verbatim), names) : ['还没接通。'])].filter(Boolean).join('\n');
        }
        const recent = last(rounds, limits.verbatim);
        const earlier = last(rounds.slice(0, rounds.length - recent.length).map(r => r.capsule).filter(Boolean), limits.earlier);
        // 对戏整段都给；对戏里带出的长文只有紧挨着的那一段给全文，更早的给摘要。
        const shown = recent.map((r, i) => novel || r.kind === 'stage' || i === recent.length - 1
            ? [r.user && mine + r.user, (r.kind === 'stage' ? '' : '【正文】\n') + r.reply].filter(Boolean).join('\n')
            : [r.user && mine + clip(r.user, NOVEL_CHARS), '（这一段的经过）' + (r.capsule || clip(r.reply, NOVEL_CHARS))].filter(Boolean).join('\n'));
        return [
            promptLabel(settings, 'meeting'),
            ...met,
            digest && labeled(settings, 'stageDigest', digest),
            ...earlier.map(text => '- ' + text),
            shown.join('\n'),
        ].filter(Boolean).join('\n');
    }
    const assemble = () => assembleRequest(settings, mode, render, { charName, userName: userLabel, bondTask });

    let result = assemble();
    while (budget > 0 && result.bodyTokens > budget) {
        if (limits.verbatim > (call ? 20 : 2)) limits.verbatim -= call ? 10 : 1;
        else if (limits.earlier > 0) limits.earlier = Math.max(0, limits.earlier - 5);
        else if (limits.meets > 0) limits.meets--;
        else if (limits.phone > 0) limits.phone--;
        else if (limits.notes > 0) limits.notes--;
        else if (limits.summaries > 0) limits.summaries--;
        else if (limits.extras > 0) limits.extras--;
        else if (limits.cast) limits.cast = false;
        else if (limits.world) limits.world = false;
        else if (limits.own) limits.own = false;
        else break;
        result = assemble();
    }
    return result;
}
