// 心声卡片：每部手机每天随机一位联系人，写一段 TA 没说出口的话。只给用户看，不进任何请求。
// 存在那部手机的 phone.hearts：[{ date, contactId, text, chatId? }]，最近十二张；正文里的手机按聊天分开。
import { resolvePhoneClock } from '../../realtime/clocks.js';
import { buildStageMessages } from '../../memory/stage-prompt.js';
import { LiveError } from '../errors.js';
import { isCardHolder } from '../../memory/card-kind.js';
import { brainFeaturePersona } from '../brain-feature.js';
import { parseWords } from '../morning.js';
import { isContactHomeChat } from '../state-view.js';

import { storyChatKey } from '../story-chat-key.js';

const KEEP = 12;
const list = value => (Array.isArray(value) ? value : []);

/** 能写心声的人：不是群，手机里有 TA 的底细；用户还不知道是谁的小号不写，免得说漏。 */
export const canFeel = (contact, thread) => !!contact && contact.kind !== 'group' && !(contact.altOf && !contact.altKnown)
    && !!(contact.isBrain || contact.personaCard || contact.profileDeck || thread?.hotMessages?.length);

/** 随机一位，近来写过的往后排。recent：写过的编号，新的在前。 */
export function pickPerson(ids, recent, random = Math.random) {
    if (!ids.length) return null;
    const skip = new Set([...new Set(recent)].slice(0, ids.length - 1));
    const rest = ids.filter(id => !skip.has(id));
    return rest[Math.min(rest.length - 1, Math.floor(random() * rest.length))];
}

export function createHeart(ctx, jobs, today, random) {
    const { store, clock, me, getSettings, getComposedState, isStoryChat, storyNow, offsetMinutes, budgetTokens } = ctx;
    /** 眼前是哪部手机；没开正文聊天时没有。 */
    function place() {
        const lifeId = store.getLifeId() ?? null;
        if (lifeId != null) return { lifeId, scope: store.scoped(lifeId), chatId: null, mine: () => true };
        const chatId = ctx.host.getChatId?.() ?? null;
        const home = ctx.host.getHomeChatRef?.();
        const key = storyChatKey(home);
        return !key || !isStoryChat() ? null : { lifeId, scope: store.story, chatId, key, mine: contact => isContactHomeChat(contact, home) };
    }
    const hearts = at => list(at.scope.getPhoneState()?.hearts).filter(item => item?.contactId && item.text && (item.storyKey ?? null) === (at.key ?? null) && (at.key || item.chatId == null));
    const people = at => { const view = getComposedState(); return Object.values(view.contacts).filter(c => at.mine(c) && !isCardHolder(c, view.appData) && canFeel(c, view.threads[c.id])).map(c => c.id); };
    const keyOf = at => `heart:${at.lifeId ?? at.key}:${today().dateStr}`;
    const cardOf = at => hearts(at).find(item => item.date === today().dateStr && getComposedState().contacts[item.contactId]) ?? null;

    function buildMessages(at, contactId) {
        const settings = getSettings(), now = clock.now(), view = getComposedState(), who = me(at.lifeId), story = at.lifeId == null ? storyNow() : null;
        const attached = story && view.worldMode === 'story_attached';
        return buildStageMessages({ mode: 'heart', settings, chatState: view, contactId, now, offsetMinutes, budget: budgetTokens,
            featurePersona: brainFeaturePersona(ctx, view.contacts[contactId], at.lifeId),
            userLabel: who.name || '用户', tavernPersona: who.tavernPersona, story, whenText: attached ? story.time : '',
            clockInfo: attached ? null : resolvePhoneClock({ worldMode: view.worldMode, calendarAnchor: view.calendarAnchor, now, offsetMinutes }) }).messages;
    }
    return {
        state() {
            const at = place();
            return at ? { ...jobs.state(keyOf(at)), card: cardOf(at), people: people(at).length } : { busy: false, error: null, card: null, people: 0 };
        },
        write({ again = false } = {}) {
            const at = place(), have = at && cardOf(at);
            if (have && !again) return Promise.resolve(have);
            const ids = at ? people(at) : [];
            if (!ids.length) return Promise.reject(new LiveError('rejected', '先加一位联系人'));
            const date = today().dateStr, before = hearts(at), contactId = pickPerson(ids, before.map(item => item.contactId), random);
            return jobs.run(keyOf(at), async ({ ask }) => {
                if (at.lifeId === 'brain' && store.getLifeId() !== at.lifeId) throw new LiveError('rejected', '手机已切换');
                const text = parseWords(await ask(buildMessages(at, contactId)))
                    .slice(0, 3).join('\n').replace(/^[「“"]([^「」“”"]*)[」”"]$/, '$1').slice(0, 600);
                if (!text) throw new LiveError('empty', '没有收到内容，再试一次');
                const next = { date, contactId, text, ...(at.chatId != null && { chatId: at.chatId, storyKey: at.key }) };
                await at.scope.mutatePhone(phone => {
                    if (at.key && storyChatKey(ctx.host.getHomeChatRef?.()) !== at.key) throw new LiveError("rejected", "正文已切换");
                    if (!phone.contacts[contactId]) return; // 写的时候把人删了
                    phone.hearts = [next, ...list(phone.hearts).filter(item => item?.date !== date || (item.storyKey ?? null) !== (at.key ?? null))].slice(0, KEEP);
                });
                return next;
            });
        },
    };
}
