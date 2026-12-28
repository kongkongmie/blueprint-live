import { bondRelationship, visibleBondStream } from '../../memory/bond-context.js';
import { meetLife } from '../../storage/life-chats.js';
import { selectVisibleContext } from '../visibility.js';
import { composeState } from '../state-view.js';
import { dossierFor, ownStory } from '../../memory/dossier-source.js';
import { labeled, renderTemplate, resolvePrompt } from '../../memory/prompts.js';
import { fillNames } from '../../memory/macros.js';
import { offlinePhoneLine, recentPhoneMessages } from '../../memory/message-format.js';
import { stripThinking } from '../../memory/output-protocol.js';
import { knownText, noteLines, personaOf, rankNotes, RECALL_LIMIT } from '../../memory/notebook.js';
import { scrubStage } from '../../memory/stage-format.js';
import { splitNovel } from '../../memory/novel-format.js';
import { PROMPT, automaticOpening, sameChat, startsMeet, trimmed } from './meet-shared.js';

export function createTavernGeneration({ me, host, st, store, kernel, clock, state }, { rows, current, emit, clear }, { mark }) {
    function openingContext() {
        if (!state.session || !state.job || rows().some(row => row.is_user && row.extra?.blueprintLiveStoryOpening)) return '';
        const text = meetLife(store.getSettings(), state.session.lifeId)?.phone.contacts[state.session.contactId]?.storyOpening?.text ?? '';
        if (text) state.job.storyOpening = true;
        return fillNames(text, { charName: meetLife(store.getSettings(), state.session.lifeId).phone.contacts[state.session.contactId].name, userName: me(state.session.lifeId).name });
    }

    /** 长文由酒馆写：组提示词那一会儿换上这段人生的我，返回换回去的函数。 */
    async function wearIdentity() {
        const { user, contacts } = meetLife(store.getSettings(), state.session.lifeId).phone;
        const { own, name, tavernPersona } = me(state.session.lifeId);
        const persona = user?.personaEnabled === false ? (own ? '' : tavernPersona) : personaOf(user, contacts[state.session.contactId], tavernPersona);
        return await st.wear?.({ name, persona }) ?? (() => {});
    }

    function supplements(index) {
        const settings = store.getSettings();
        const user = rows()[index - 1];
        const opening = startsMeet(rows(), state.session.start, index - 1);
        const life = meetLife(settings, state.session.lifeId);
        const thread = life.phone.threads[state.session.contactId];
        const contact = life.phone.contacts[state.session.contactId];
        const view = composeState({ phone: life.phone, chat: life.chat });
        const { agreements } = selectVisibleContext(view, { kind: 'dm', contactId: state.session.contactId });
        const summaries = (thread?.softSummaries ?? [])
            .filter(summary => summary.diaryText?.trim() && (summary.at ?? summary.createdAt ?? 0) >= (thread?.lifeMeetLastAt ?? 0)).slice(-3);
        const userName = me(state.session.lifeId).name;
        const recent = recentPhoneMessages(thread, 8, { summaries });
        const phoneLines = recent.map(message => offlinePhoneLine(message, contact.name, userName)).filter(Boolean);
        const notes = rankNotes(thread?.notebook, [stripThinking(user?.mes), ...phoneLines].join('\n'), RECALL_LIMIT,
            { now: clock.now(), options: settings.notebook });
        const block = (id, value) => value && renderTemplate(resolvePrompt(id, settings).text, { content: value, charName: contact.name });
        const relationship = bondRelationship(thread?.bond, contact.name);
        const dossier = dossierFor({ cardFiles: life.phone.cardFiles, appData: life.chat?.appData }, contact);
        // 手机给 TA 建的卡里已经写着世界观和关系，用酒馆原卡见面才在这里补。
        const avatar = state.session.chatKey?.avatar, tavernCard = !!avatar && avatar === (contact.cardOriginName ? contact.cardAvatar : life.source?.avatar);
        const content = [
            relationship && renderTemplate(resolvePrompt('bond_context', settings).text, { relationship }),
            state.session.visit && index === state.session.start && renderTemplate(resolvePrompt(state.session.visit === 'encounter' ? 'bond_encounter_open' : 'bond_visit_open', settings).text, { ...state.session, charName: contact.name }),
            block('life_meet_world_contact', contact.cardOriginName && contact.cardOriginName !== contact.name && state.session.chatKey?.avatar === contact.cardAvatar),
            opening && labeled(settings, 'place', state.session.place),
            opening && !automaticOpening(user) && labeled(settings, 'intent', state.session.intent),
            // 专属聊天的第一楼已经是角色卡开场白，不再重复给。
            state.session.chatKey && life.source?.type === 'card' ? '' : openingContext(),
            // 出门期间也保留联系人当前的活动。
            view.away?.[state.session.contactId] && `${contact.name}此刻：${view.contacts[state.session.contactId].doing}`,
            block('relation_now', thread?.relationNow?.text),
            block('c_knows_u', knownText(thread)),
            block('notebook_recall', notes.length && noteLines(notes)),
            ...agreements.filter(a => a.state === 'active' && a.withContactId === state.session.contactId).slice(-6).map(a => a.text),
            ...summaries.map(summary => summary.diaryText),
            labeled(settings, 'recentPhone', phoneLines.join('\n'), '\n'),
            ...(tavernCard ? [labeled(settings, 'world', dossier.world), labeled(settings, 'relations', dossier.relations, '\n')] : []),
            block('cast', dossier.cast), labeled(settings, 'history', dossier.prior), block('with_user', ownStory(dossier)), block('if_setting', dossier.ifSetting),
        ].filter(v => typeof v === 'string' && v.trim()).map(stripThinking).filter(Boolean).join('\n');
        return trimmed(fillNames(renderTemplate(resolvePrompt('life_meet_supplement', settings).text, { content, charName: contact.name }),
            { charName: contact.name, userName }));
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
                if (same()) emit('text', { text: splitNovel(visibleBondStream(text)).body });
            }),
            host.on(host.eventTypes.MESSAGE_RECEIVED, floor => { if (floor === index) tag(); }),
            host.on(host.eventTypes.GENERATION_STOPPED, () => { if (same()) state.job.upstreamStopped = true; }),
        ];
        try {
            rows().forEach(scrubStage);
            st.prompt(PROMPT, supplements(index), () => kernel.isEnabled() && same());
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
