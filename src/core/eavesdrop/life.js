// 人生里没有用户的群：拼一次请求，写回这段人生的存档。记录挂在 phone.groups[id].watch。
import { readStoryContext } from '../../memory/context-reader.js';
import { buildChatMessages } from '../../memory/prompt-builder.js';
import { clockText } from '../../memory/relative-time.js';
import { resolvePhoneClock } from '../../realtime/clocks.js';
import { chatStickers } from '../../stickers/sent.js';
import { restoreAppNames } from '../../social/feed-names.js';
import { makeId } from '../../storage/schema.js';
import { resolveContactWorld } from '../contact-world.js';
import { LiveError } from '../errors.js';
import { lazyCopy } from '../lazy-view.js';
import { groupBrief } from '../life-groups.js';
import { myNet } from '../net-name.js';
import { ownPrompt } from '../own/state.js';
import { readLook, speakersOf } from './reply.js';
import { afterLook, groupAlarm, groupAsk } from './trace.js';

export function createLifeLook(ctx) {
    const { store, clock, subApi, getSettings, getComposedState, offsetMinutes } = ctx;
    const live = id => store.scoped(id);

    /** 现在能不能往下看；不能就说原因。 */
    function blocked() {
        const lifeId = store.getLifeId();
        if (lifeId == null || lifeId === 'brain') return '请先进入一段人生';
        return ctx.lifeMeet?.paused?.(lifeId) ? '线下模式进行中，散场之后再来看' : '';
    }

    async function look(id, signal) {
        const lifeId = store.getLifeId(), scope = live(lifeId), settings = getSettings(), now = clock.now();
        const base = getComposedState(lifeId, lifeId), contact = base.contacts[id], group = base.groups[id];
        const me = ctx.me(lifeId), story = readStoryContext([]);
        const world = resolveContactWorld(contact, base, lifeId, scope.getPhoneState());
        const wx = world.worldMode !== 'parallel' && settings.location?.city ? await ctx.weather.getDualWeather({ contact, world, story, storyOnly: true }) : { summary: '' };
        signal.throwIfAborted();
        await store.flushPhone();
        const brief = groupBrief(group, base, settings, me.name || '用户');
        const view = Object.assign(lazyCopy(base), { worldMode: world.worldMode, contacts: Object.assign(lazyCopy(base.contacts), { [id]: brief.contact }) });
        const thread = base.threads[id];
        const history = (thread?.hotMessages ?? []).filter(m => m.kind === 'system_note' || (Array.isArray(m.plotMembers) && group.participantIds.every(member => m.plotMembers.includes(member))));
        // 旧群摘要没有逐条知情范围，不能混入加入新成员后的请求。
        view.threads = { ...base.threads, [id]: { ...thread, hotMessages: history, softSummaries: [], archiveShards: [], pinnedMessages: [] } };
        const stickers = chatStickers(ctx.stickers, contact, history);
        const own = ownPrompt(settings, base.contacts, group.participantIds, now, null);
        const alarm = groupAlarm(settings, group.watch, group.participantIds, key => base.contacts[key]?.name);
        const prompt = buildChatMessages({
            settings, chatState: view, contactId: id, userBatchIds: [], story, now, stickers: stickers.sample(), userName: me.name,
            budget: ctx.budgetTokens, weatherSummary: wx.summary, nowNote: own.note, can: { bilingual: own.can.bilingual }, groupTask: brief.task, peekNotice: alarm,
            clockInfo: resolvePhoneClock({ worldMode: world.worldMode, calendarAnchor: world.calendarAnchor, storyTime: '', now, offsetMinutes }),
        });
        if (ctx.budgetTokens > 0 && prompt.meta.overBudget) throw new LiveError("rejected","内容超出手机提示词预算");
        const result = await subApi.request({ messages: prompt.messages, maxTokens: ctx.maxTokens, purpose: 'eavesdrop', priority: 'interactive', manual: true, signal });
        signal.throwIfAborted();
        const at = clock.now(), told = prompt.meta.blocks.some(b => b.id === 'peek_notice' && !b.empty);
        const messages = readLook(restoreAppNames(result.text, base.feed), { group, contacts: base.contacts, stickers, history, now: at, newId: () => makeId('msg', at),
            myNames: [me.name, prompt.meta.userLabel, myNet(base)], stamp: { displayTime: clockText(at, offsetMinutes) } });
        if (!messages.length) throw new LiveError('empty', '这次没写成，再点一下重试');
        await scope.mutatePhone(p => {
            signal.throwIfAborted();
            const thread = p.threads[id], target = p.groups?.[id];
            if (!thread || !target || target.withUser !== false || JSON.stringify(target.participantIds) !== JSON.stringify(group.participantIds)) throw new LiveError('unknown', '这个群已经不在了');
            thread.hotMessages.push(...messages);
            thread.unreadCount = (thread.unreadCount ?? 0) + messages.length;
            target.watch = afterLook(target.watch, { id: makeId('trace', at), members: target.participantIds, speakers: speakersOf(messages), now: at, told });
        });
    }

    return {
        blocked, look,
        place: () => 'life:' + store.getLifeId(),
        unread: id => getComposedState().threads[id]?.unreadCount ?? 0,
        async seen(id) {
            if (!store.getPhoneState().threads[id]?.unreadCount) return;
            await store.mutatePhone(p => { const t = p.threads[id]; if (t) { t.unreadCount = 0; t.lastReadMsgId = t.hotMessages.at(-1)?.id ?? null; } });
        },
        /** 私聊时要不要问一句。返回 { text, groups }，说出口后把 groups 交给 asked。 */
        ask(phone, contactId) {
            const rooms = Object.values(phone?.groups ?? {}).filter(g => g.withUser === false && g.watch?.trace?.stage === 'group' && g.participantIds.includes(contactId));
            return { text: groupAsk(getSettings(), rooms.map(g => g.name)), groups: rooms.map(g => g.id) };
        },
        asked(phone, groups = []) {
            for (const id of groups) { const trace = phone.groups?.[id]?.watch?.trace; if (trace?.stage === 'group') trace.stage = 'done'; }
        },
    };
}
