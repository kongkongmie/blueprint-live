import { selectVisibleContext } from '../visibility.js';
import { composeState } from '../state-view.js';
import { resolveContactProfile } from '../../memory/card-cleaner.js';
import { renderTemplate, resolvePrompt } from '../../memory/prompts.js';
import { fillNames } from '../../memory/macros.js';
import { personaOf } from '../../memory/notebook.js';
import { scrubStage } from '../../memory/stage-format.js';
import { splitNovel } from '../../memory/novel-format.js';
import { PROMPT, sameChat, trimmed } from './meet-shared.js';

export function createTavernGeneration({ me, host, st, store, kernel, state }, { rows, current, emit, clear }, { mark }) {
    function openingContext() {
        if (!state.session || !state.job || rows().some(row => row.is_user && row.extra?.blueprintLiveStoryOpening)) return '';
        const text = store.getSettings().lives[state.session.lifeId]?.phone.contacts[state.session.contactId]?.storyOpening?.text ?? '';
        if (text) state.job.storyOpening = true;
        return fillNames(text, { charName: store.getSettings().lives[state.session.lifeId].phone.contacts[state.session.contactId].name, userName: me(state.session.lifeId).name });
    }

    /** 长文由酒馆写：组提示词那一会儿换上这段人生的我，返回换回去的函数。 */
    async function wearIdentity() {
        const { user, contacts } = store.getSettings().lives[state.session.lifeId].phone;
        const { own, name, tavernPersona } = me(state.session.lifeId);
        const persona = user?.personaEnabled === false ? (own ? '' : tavernPersona) : personaOf(user, contacts[state.session.contactId], tavernPersona);
        return await st.wear?.({ name, persona }) ?? (() => {});
    }

    function supplements() {
        const life = store.getSettings().lives[state.session.lifeId];
        const thread = life.phone.threads[state.session.contactId];
        const contact = life.phone.contacts[state.session.contactId];
        const view = composeState({ phone: life.phone, chat: life.chat });
        const { agreements } = selectVisibleContext(view, { kind: 'dm', contactId: state.session.contactId });
        const summaries = (thread?.softSummaries ?? []).filter(summary => (summary.at ?? summary.createdAt ?? 0) >= (thread?.lifeMeetLastAt ?? 0));
        const content = [
            state.session.place,
            // 专属聊天的第一楼已经是角色卡开场白，不再重复给。
            state.session.chatKey && life.source?.type === 'card' ? '' : openingContext(),
            // 送出门还没回来：见面就是在那边碰上的。
            view.away?.[state.session.contactId] && `${contact.name}此刻：${view.contacts[state.session.contactId].doing}`,
            thread?.relationNow?.text && '现在的关系：' + thread.relationNow.text,
            ...agreements.filter(a => a.state === 'active' && a.withContactId === state.session.contactId).slice(-6).map(a => a.text),
            ...summaries.slice(-3).map(summary => summary.diaryText),
            resolveContactProfile(contact).history,
        ].filter(v => typeof v === 'string' && v.trim()).map(trimmed).join('\n');
        return content ? trimmed(renderTemplate(resolvePrompt('life_meet_supplement', store.getSettings()).text, { content })) : '';
    }

    async function generate(p, index, execute) {
        const key = state.session.chatKey;
        const same = () => !!state.job && sameChat(current(), key) && state.session?.pending?.id === p.id;
        const tag = () => {
            const row = rows()[index];
            if (same() && rows().length === index + 1 && row && !row.is_user && !row.is_system) mark(row, p, 'reply');
        };
        const listeners = [
            host.on(host.eventTypes.STREAM_TOKEN_RECEIVED, text => {
                tag();
                if (same()) emit('text', { text: splitNovel(text).body });
            }),
            host.on(host.eventTypes.MESSAGE_RECEIVED, floor => { if (floor === index) tag(); }),
            host.on(host.eventTypes.GENERATION_STOPPED, () => { if (same()) state.job.upstreamStopped = true; }),
        ];
        try {
            rows().forEach(scrubStage);
            st.prompt(PROMPT, supplements(), () => kernel.isEnabled() && same());
            const takeOff = await wearIdentity();
            try {
                const result = await execute();
                tag();
                return result;
            } finally { takeOff(); }
        } finally {
            clear();
            listeners.forEach(unsubscribe => unsubscribe());
        }
    }

    return { openingContext, generate };
}
