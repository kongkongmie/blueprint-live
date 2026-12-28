import { reserveBudget } from '../realtime/budget.js';
import { resolveZoneParts } from '../realtime/clocks.js';
// 对戏内核：见面里的短 RP。请求走副 API，双楼写入、回滚、停止与恢复都交给 life-meet 的同一套轮次。
import { dropTaskHeads } from '../memory/reply-blocks.js';
import { brainFeaturePersona } from './brain-feature.js';
import { buildStageMessages } from '../memory/stage-prompt.js';
import { parseMeowFM } from '../memory/context-reader.js';
import { takeBond } from '../memory/bond-lines.js';
import { visibleBondStream } from '../memory/bond-context.js';
import { splitNovel } from '../memory/novel-format.js';
import { buildTask, estimateTokens } from '../memory/request.js';
import { parseSoftSummaryReply } from '../memory/soft-summary.js';
import { STAGE_KEY, readStage, scrubStage, splitStageReply } from '../memory/stage-format.js';
import { renderTemplate, resolvePrompt } from '../memory/prompts.js';
import { readReplyMetadata } from '../transport/adapters/reply-metadata.js';
import { resolvePhoneClock } from '../realtime/clocks.js';
import { lifeMeetError } from './life-meet.js';
import { automaticOpening, startsMeet } from './life-meet/meet-shared.js';
import { myNet } from './net-name.js';
import { composeState } from './state-view.js';

const CODES = { cancelled: 'STOPPED', timeout: 'TIMEOUT', unknown_outcome: 'UNKNOWN_OUTCOME', unconfigured: 'SUBAPI_UNCONFIGURED' };

// 这次见面的原文攒到这么多 token，就把前面的压成一则总结，只留最近一截原文。总结记在压到的那一楼上，跟着聊天走。
const FOLD_AT = 12_000, FOLD_KEEP = 4_000;
const DIGEST = 'blueprintLiveMeetDigest';

export function createLifeStage(ctx, lifeMeet) {
    const { me, host, kernel, store, subApi, getSettings, offsetMinutes, budgetTokens = null, logger = console } = ctx;
    const rows = () => lifeMeet.rows?.() ?? host.getChat();

    // 副 API 没配好就在写任何东西之前拒绝。manual:false 让路由器不可能落到主 API。
    function requireSubApi() {
        kernel.guard();
        if (!subApi.status({ manual: false }).configured) throw lifeMeetError('SUBAPI_UNCONFIGURED', '对戏要先接好模型，去设置里接一下');
    }

    /** 长文和对戏是同一段对话：index 之前、上一则总结之后的每一轮。 */
    function talkBefore(index) {
        const { start } = lifeMeet.current();
        const floors = lifeMeet.replyFloors().filter(floor => floor >= start && floor < index && !rows()[floor].is_system);
        const at = floors.findLastIndex(floor => rows()[floor].extra?.[DIGEST]);
        return { digest: rows()[floors[at]]?.extra[DIGEST] ?? '', rounds: floors.slice(at + 1).map(floor => {
            const row = rows()[floor], user = rows()[floor - 1];
            const stage = readStage(row);
            const userText = !user?.is_user || user?.is_system || automaticOpening(user) ? '' : readStage(user)?.mes ?? splitNovel(user?.mes).body;
            return { floor, user: userText, ...(stage
                ? { kind: 'stage', reply: stage.mes, capsule: '' }
                : { kind: 'novel', reply: splitNovel(row.mes).body, capsule: lifeMeet.capsuleOf(row) }) };
        }) };
    }

    async function summarize({ digest, rounds }, signal) {
        const { lifeId, contactId } = lifeMeet.current();
        const charName = store.scoped(lifeId).getPhoneState().contacts[contactId].name, userName = me(lifeId).name || '用户';
        const messagesText = [digest, ...rounds.flatMap(r => [r.user && `【${userName}】\n${r.user}`, r.kind === 'novel' && r.capsule || r.reply])].filter(Boolean).join('\n');
        if (!messagesText) return '';
        const { messages } = buildTask(getSettings(), 'summary', {
            source: tpl => tpl.raw(resolvePrompt('meet_digest', getSettings()).user, { messagesText }), task: tpl => tpl('meet_digest'),
        }, { charName, userName });
        const { text } = await subApi.request({ messages, signal, purpose: 'life-stage', priority: 'interactive', manual: false });
        return parseSoftSummaryReply(text).diaryText;
    }

    async function talkFor({ index, mode, signal }) {
        const talk = talkBefore(index), { rounds } = talk;
        const size = r => estimateTokens(r.user + (r.kind === 'novel' && mode !== 'novel' && r.capsule || r.reply));
        if (rounds.reduce((n, r) => n + size(r), 0) <= FOLD_AT) return talk;
        let at = rounds.length - 1; // 最后一轮总留原文
        for (let kept = size(rounds[at]); at > 0 && kept + size(rounds[at - 1]) <= FOLD_KEEP; at--) kept += size(rounds[at - 1]);
        if (!at) return talk;
        const last = rows()[rounds[at - 1].floor];
        try {
            const digest = await summarize({ ...talk, rounds: rounds.slice(0, at) }, signal);
            if (!digest) return talk;
            last.extra[DIGEST] = digest;
            return { digest, rounds: rounds.slice(at) };
        } catch (error) {
            if (signal?.aborted) throw error;
            logger.warn?.('[蓝图Live] 剧情总结没写成，这一轮照旧带原文', error);
            return talk;
        }
    }

    async function request({ input, index, mode, signal }) {
        const talk = await talkFor({ index, mode, signal });
        const session = lifeMeet.current();
        const scope = store.scoped(session.lifeId);
        const chatState = composeState({ phone: scope.getPhoneState(), chat: scope.getChatState() });
        const settings = getSettings();
        const contact = chatState.contacts[session.contactId];
        if (!contact) throw lifeMeetError('CONTACT_MISSING', '找不到这段人生的联系人');
        const who = me(session.lifeId), userLabel = who.name || '用户';
        const opening = startsMeet(rows(), session.start, index);
        const generatedInput = session.visit && index === session.start || (rows()[index] ? automaticOpening(rows()[index]) : !session.pending?.text?.trim());
        if (session.visit && index === session.start) input = renderTemplate(resolvePrompt(session.visit === 'encounter' ? 'bond_encounter_open' : 'bond_visit_open', settings).text, { ...session, charName: contact.name });
        const { messages } = buildStageMessages({
            storyOpening: lifeMeet.openingContext?.(), place: opening ? session.place : '',
            intent: opening && !generatedInput ? session.intent : '', sky: session.weather || session.sky, length: session.length, mode,
            settings, chatState, contactId: session.contactId, input, generatedInput, userLabel, offsetMinutes, budget: budgetTokens, now: session.at,
            featurePersona: brainFeaturePersona(ctx, contact, session.lifeId),
            ...talk,
            tavernPersona: who.tavernPersona,
            clockInfo: resolvePhoneClock({ worldMode: chatState.worldMode, calendarAnchor: chatState.calendarAnchor, now: session.at,
                offsetMinutes }),
        });
        return { messages, contact, selfNames: [userLabel, myNet(chatState)] };
    }

    async function produce({ input, index, signal }) {
        let result, contact, selfNames;
        try {
            const made = await request({ input, index, signal }), { messages } = made;
            ({ contact, selfNames } = made);
            const session = lifeMeet.current();
            const plannedVisit = ['encounter', 'bond'].includes(session?.visit) && index === session.start;
            if (plannedVisit) {
                const dateStr = resolveZoneParts(ctx.clock.now(), { offsetMinutes }).dateStr;
                const budget = await reserveBudget({ store: store.scoped(session.lifeId), getSettings, subApi, kernel: ctx.kernel, dateStr });
                if (!budget.ok) throw lifeMeetError('UPSTREAM_ERROR', '今日后台额度不足，请稍后再试');
            }
            result = await subApi.request({ messages, signal, purpose: 'life-stage', priority: plannedVisit ? 'background' : 'interactive', manual: false });
        } catch (error) {
            if (!error.kind && error.code === 'CONTACT_MISSING') throw error;
            throw lifeMeetError(CODES[error.kind] ?? 'UPSTREAM_ERROR', error.message);
        }
        if (/^(length|max_tokens)$/i.test(readReplyMetadata(result).finishReason ?? '')) throw lifeMeetError('UPSTREAM_ERROR', '回复没写完就被截断，未保存');
        const relation = takeBond(result.text);
        const reply = splitStageReply(relation.text, { speaker: contact.name, selfNames });
        if (!reply.mes) throw lifeMeetError('EMPTY_REPLY', '没有收到可用的对戏内容');
        return { mes: reply.mes, extra: { blueprintLiveBondRestore: relation.act?.kind === 'restore', [STAGE_KEY]: { v: 1, raw: reply.raw, mes: reply.mes } } };
    }

    async function sendStage({ sessionId, text }) {
        requireSubApi();
        if (lifeMeet.current()?.visit && rows().length === lifeMeet.current().start) return openStageVisit({ sessionId });
        const original = String(text ?? '');
        const name = me(lifeMeet.current()?.lifeId).name || '你';
        return lifeMeet.appendPair({
            sessionId, text: original,
            user: opening => {
                const mes = original.trim() ? original : opening;
                return { name, mes, extra: { [STAGE_KEY]: { v: 1, raw: mes, mes } } };
            },
            produce: (signal, index, onText, input) => produce({ input, index, signal }),
        });
    }

    const openStageVisit = ({ sessionId }) => lifeMeet.openVisit({ sessionId, produce: (signal, index) => produce({ input: '', index, signal }) });

    async function changeStage({ sessionId, action }) {
        if (action !== 'add') return lifeMeet.api.change({ sessionId, action });
        requireSubApi();
        const index = rows().length - 1;
        if (!readStage(rows()[index])) throw lifeMeetError('STALE_REPLY', '最后一段不是对戏');
        return lifeMeet.api.change({ sessionId, action, produce: signal => {
            if (lifeMeet.current().visit && index === lifeMeet.current().start) return produce({ input: '', index, signal });
            const user = rows()[index - 1];
            const input = readStage(user)?.mes;
            if (!input) throw lifeMeetError('STALE_REPLY', '找不到这一段对应的用户原文');
            return produce({ input, index: index - 1, signal });
        } });
    }

    let off = null;
    return {
        openStageVisit,
        novel: {
            requireRoute: requireSubApi,
            async produce({ text, index, signal, onText }) {
                const { messages } = await request({ input: text, index, mode: 'novel', signal });
                let result;
                const stream = raw => {
                    const body = raw.match(/<live>([\s\S]*?)(?:<\/live>|$)/i)?.[1];
                    if (body !== undefined) onText?.(dropTaskHeads(visibleBondStream(body)).replace(/^\s*【[^】\n]{0,4}$/, '').replace(/\[LOAD:\]|\[(?:L(?:O(?:A(?:D(?::?)?)?)?)?)?$/gi, ''));
                };
                try { result = await subApi.request({ messages, signal, onText: stream, purpose: 'life-novel', manual: false, priority: 'interactive' }); }
                catch (error) { throw lifeMeetError(CODES[error.kind] ?? 'UPSTREAM_ERROR', error.message); }
                if (/^(length|max_tokens)$/i.test(readReplyMetadata(result).finishReason ?? '')) {
                    throw lifeMeetError('UPSTREAM_ERROR', '回复未写完，请调高最大回复长度');
                }
                const relation = takeBond(result.text);
                const source = dropTaskHeads(relation.text.match(/<live>([\s\S]*?)(?:<\/live>|$)/i)?.[1] ?? relation.text);
                const mes = splitNovel(source).body, summary = parseMeowFM(source);
                if (!mes) throw lifeMeetError('EMPTY_REPLY', '没有收到可用正文');
                return { mes, extra: { blueprintLiveBondRestore: relation.act?.kind === 'restore', blueprintLiveMeetCapsule: summary?.plot ?? summary?.scene ?? '' } };
            },
        },
        /** 散场用：把这次见面整个压成一则总结。 */
        digest: ({ signal } = {}) => summarize(talkBefore(Infinity), signal),
        api: { sendStage, changeStage },
        module: {
            id: 'life-stage',
            // 酒馆在存盘前等这个事件，手改时新写进去的心声来得及剥掉。
            activate() { off = host.on(host.eventTypes.MESSAGE_EDITED, index => { scrubStage(rows()?.[index]); }); },
            deactivate() { off?.(); off = null; },
        },
    };
}
