import { brainFeaturePersona } from './brain-feature.js';
// 「一次写完、封着等」的共用底子：信箱和交换日记都从这里发请求、记忙闲、在聊天里留条。
// 写的东西先存成草稿，哪一步失败都原样留着，错误记在草稿上；落完盘才算不忙。
import { takeBond } from '../memory/bond-lines.js';
import { buildStageMessages } from '../memory/stage-prompt.js';
import { clockText } from '../memory/relative-time.js';
import { resolvePhoneClock, resolveZoneParts } from '../realtime/clocks.js';
import { createThread, makeId } from '../storage/schema.js';
import { LiveError } from './errors.js';
import { composeState } from './state-view.js';

/** purpose：副 API 用途；changed(contactId)：忙闲或草稿变了，叫界面重画。 */
export function createLifeWriter(ctx, { purpose, changed }) {
    const { store, kernel, clock, subApi, me, getSettings, budgetTokens, logger = console } = ctx;
    const running = new Map(); // `${lifeId}:${contactId}:${kind}` → AbortController
    const keyOf = (lifeId, contactId, kind) => `${lifeId}:${contactId}:${kind}`;
    const offset = () => resolveZoneParts(clock.now(), { offsetMinutes: ctx.offsetMinutes }).offsetMinutes;
    const inLife = id => id != null;
    const phoneNow = () => inLife(store.getLifeId()) ? store.getPhoneState() : null;

    return {
        offset, inLife, phoneNow,
        busy: (contactId, kind) => running.has(keyOf(store.getLifeId(), contactId, kind)),
        cancel: (contactId, kind, reason) => running.get(keyOf(store.getLifeId(), contactId, kind))?.abort(new LiveError('cancelled', reason)),
        clear: () => running.clear(),
        /** 现在能不能对这位联系人动手；不能就说清为什么。 */
        need(contactId, refusal) {
            kernel.guard();
            const lifeId = store.getLifeId(), contact = phoneNow()?.contacts?.[contactId];
            if (!contact || contact.kind === 'group') throw new LiveError('rejected', refusal);
            if (ctx.lifeMeet?.paused?.(lifeId)) throw new LiveError('rejected', '线下模式进行中，散场之后再来');
            return { lifeId, contact, scope: store.scoped(lifeId) };
        },
        /**
         * 发一次请求再落盘（commit）。keep(draft) 存草稿；words = { busy, cancelled }；
         * signal(userLabel) 给出最新信号，at 是 TA 动笔的时刻，其余字段交给 buildStageMessages。
         */
        async ask({ lifeId, contactId, scope, kind, draft, keep, words, parse, commit, signal, at, ...rest }) {
            const key = keyOf(lifeId, contactId, kind);
            if (running.has(key)) throw new LiveError('busy', words.busy);
            const controller = new AbortController(), untrack = kernel.requests.track(controller);
            running.set(key, controller);
            try {
                await keep(draft);
                changed(contactId);
                if (!subApi.status({ manual: false }).configured) throw new LiveError('unconfigured', '这里要先接好模型，去设置里接一下');
                controller.signal.throwIfAborted();
                if (lifeId === 'brain' && store.getLifeId() !== lifeId) throw new LiveError('cancelled', '手机已切换');
                const settings = getSettings(), who = me(lifeId), userLabel = who.name || '用户';
                const chatState = composeState({ phone: scope.getPhoneState(), chat: scope.getChatState() });
                const contact = chatState.contacts[contactId];
                const { messages } = buildStageMessages({
                    ...rest, featurePersona: brainFeaturePersona(ctx, contact, lifeId), input: signal(userLabel), settings, chatState, contactId, userLabel, now: at, offsetMinutes: ctx.offsetMinutes, budget: budgetTokens, tavernPersona: who.tavernPersona,
                    clockInfo: resolvePhoneClock({ worldMode: chatState.worldMode, calendarAnchor: chatState.calendarAnchor, now: at,
                        offsetMinutes: ctx.offsetMinutes }),
                });
                const result = await subApi.request({ messages, signal: controller.signal, purpose, priority: 'interactive', manual: false });
                controller.signal.throwIfAborted();
                if (lifeId === 'brain' && store.getLifeId() !== lifeId) throw new LiveError('cancelled', '手机已切换');
                const relation = kind === 'letter' ? takeBond(result.text) : { text: result.text };
                const saved = await commit(parse(relation.text, contact.name));
                if (relation.act?.kind === 'restore') await ctx.bond?.applyTheirs(contactId, { theirs: 'ok' }, lifeId);
                return saved;
            } catch (error) {
                const message = controller.signal.aborted ? '' : error?.message || '没有成功，再试一次';
                await keep({ ...draft, ...(message && { error: message }) }).catch(reason => logger.warn?.('[蓝图Live] 草稿没存上', reason));
                throw controller.signal.aborted ? new LiveError('cancelled', words.cancelled) : error;
            } finally {
                untrack();
                running.delete(key);
                changed(contactId);
            }
        },
        /** 在聊天里留一条。时间不早于最后一条，免得补到的东西插到前面去。 */
        leave(phone, contactId, at, payload, from = contactId) {
            const thread = phone.threads[contactId] ??= createThread(contactId);
            const createdAt = Math.max(at, thread.hotMessages.at(-1)?.createdAt ?? 0);
            const msg = { id: makeId('mail', createdAt), from, ...payload, createdAt, displayTime: clockText(createdAt, offset()),
                deliveryState: 'sent', visibility: 'private', markedForStory: false, origin: 'live' };
            thread.hotMessages.push(msg);
            if (from !== 'me') thread.unreadCount = (thread.unreadCount ?? 0) + 1;
            return msg.id;
        },
    };
}
