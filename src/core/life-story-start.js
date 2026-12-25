import { buildCleanPrompt, derivePersonaText, estimateTokens, normalizeProfileDeck, parseCleanOutput } from '../memory/card-cleaner.js';
import { readStoryContext } from '../memory/context-reader.js';
import { putNote, setRelation } from '../memory/notebook.js';
import { applyCleanPlaces } from '../memory/story-places.js';
import { readReplyMetadata } from '../transport/adapters/reply-metadata.js';

const fail = (code, message) => Object.assign(new Error(message), { code });
const trimmed = value => String(value ?? '').trim();

export function createStoryStart({ host, store, bus, kernel, subApi, getSettings, clock }) {
    const running = new Map();
    const lookup = lifeId => Object.hasOwn(store.getSettings().lives ?? {}, lifeId) ? store.getSettings().lives[lifeId] : null;
    const requireRoute = () => {
        kernel.guard();
        if (!subApi.status({ manual: false }).configured) throw fail('SUBAPI_UNCONFIGURED', '先接好模型，再整理剧情');
    };
    function build(name, material, settings) {
        const { messages } = buildCleanPrompt({
            userMemory: true, charName: name, personaMode: 'cleaned', personaText: material.persona || name,
            extractFromPersona: true, extractSources: material.sources, settings,
        });
        if (!messages.length) throw fail('STORY_EMPTY', '这段聊天没有可整理的剧情');
        return messages;
    }
    const estimate = messages => ({ inputTokens: messages.reduce((total, message) => total + estimateTokens(message.content), 0) });

    async function prepare({ avatar, chatId }) {
        requireRoute();
        if (typeof avatar !== 'string' || typeof chatId !== 'string' || !avatar || !chatId) throw fail('STORY_SOURCE', '请选择角色卡与剧情聊天');
        let card;
        try { card = await host.readCard(avatar); }
        catch { throw fail('STORY_CARD_MISSING', '来源角色卡已删除或无法读取'); }
        const { rows, metadata } = await host.readStoryChat(avatar, chatId);
        requireRoute();
        const settings = getSettings();
        const rules = settings.rules.storyHistory;
        const max = rules.maxHistoryChars;
        const story = readStoryContext(rows, {
            ...rules, clean: host.cleanStory, floors: 12, historyFloors: Math.max(8, rules.historyFloors), enabled: true, chatId, summaryMetadata: metadata,
        });
        const summaries = story.recent.slice().reverse().map(({ fm }) => [fm.time, fm.scene, fm.plot || fm.anchor].filter(Boolean).join('｜')).join('\n');
        const sources = [
            { title: '正文大总结与楼层摘要', content: trimmed(story.megaTail + '\n' + summaries).slice(0, max) },
            { title: '最近正文节选', content: story.chatHistory.map(row => row.speaker + '：' + row.text).join('\n').slice(-max) },
        ].filter(item => item.content);
        if (!sources.length) throw fail('STORY_EMPTY', '这段聊天没有可整理的剧情');
        const material = { persona: trimmed(card.description).slice(0, max), sources };
        const position = ['time', 'scene'].map(key => trimmed(story.recent.find(row => row.fm[key])?.fm[key])).filter(Boolean).join(' · ').slice(0, 360);
        return {
            userName: trimmed(rows.findLast(row => row.is_user && !row.is_system)?.name),
            card, reference: { avatar, chatId, name: card.name }, material,
            opening: position ? '【剧情停点】' + position : '',
            estimate: estimate(build(card.name, material, settings)),
        };
    }

    function status(lifeId) {
        const entry = lookup(lifeId)?.storyClean;
        if (!entry) throw fail('STORY_SOURCE', '这段人生没有剧情整理任务');
        const active = running.get(lifeId);
        return { lifeId, phase: active ? 'running' : entry.phase, estimate: active?.estimate ?? entry.estimate, ...(active && { progress: active.progress }), error: entry.error };
    }
    const emit = lifeId => bus.emit('lifeStory:clean', status(lifeId));

    async function clean({ lifeId, confirm = false } = {}) {
        const entry = lookup(lifeId)?.storyClean;
        if (!entry) throw fail('STORY_SOURCE', '这段人生没有剧情整理任务');
        if (entry.phase === 'done' || running.has(lifeId)) return status(lifeId);
        const life = lookup(lifeId);
        const messages = build(life.source.reference.name, entry.material, getSettings());
        const usage = estimate(messages);
        if (confirm !== true) return { ...status(lifeId), estimate: usage };
        requireRoute();
        const controller = new AbortController();
        running.set(lifeId, { controller, estimate: usage, progress: 'requesting' });
        const check = () => {
            kernel.guard();
            controller.signal.throwIfAborted();
            if (!lookup(lifeId)) throw fail('LIFE_MISSING', '这段人生已不存在');
        };
        try {
            emit(lifeId);
            const reply = await subApi.request({ messages, purpose: 'live-clean', priority: 'interactive', manual: false, signal: controller.signal });
            const truncated = /^(length|max_tokens)$/i.test(readReplyMetadata(reply).finishReason ?? '');
            const parsed = parseCleanOutput(reply.text, { personaMode: 'cleaned', truncated });
            if (truncated || !parsed.hasAny) throw fail('STORY_CLEAN_FAILED', '剧情整理未返回完整设定');
            check();
            running.get(lifeId).progress = 'saving';
            emit(lifeId);
            await store.mutateSettings(settings => {
                check();
                const target = settings.lives[lifeId];
                const contact = target.phone.contacts[entry.contactId];
                const thread = target.phone.threads[entry.contactId];
                if (!contact || !thread) throw fail('CONTACT_MISSING', '人生里的联系人已不存在');
                const now = clock.now();
                const deck = normalizeProfileDeck(contact.profileDeck);
                const cards = [
                    ['persona', '人设', parsed.personaCleaned || contact.personaCard],
                    ['world', '轻量世界观', parsed.world],
                    ['history', '历史故事', parsed.history],
                    ['relations', '人物关系', parsed.relationsMermaid, parsed.relationsNote],
                ];
                for (const [kind, title, raw, note] of cards) {
                    const content = trimmed(raw);
                    const id = 'card-' + kind;
                    if (content && !deck.cards.some(card => card.id === id)) deck.cards.push({ id, kind, title, content, note: trimmed(note), copyMode: 'cleaned' });
                }
                contact.profileDeck = normalizeProfileDeck({ ...deck, cleanedAt: now, cleanedSource: {
                    chatId: target.source.reference.chatId, charName: contact.name, apiRoute: 'subapi',
                } });
                contact.personaCard = derivePersonaText(contact.profileDeck) ?? contact.personaCard;
                if (!contact.chatVoice) contact.chatVoice = trimmed(parsed.chatVoice);
                applyCleanPlaces(contact, parsed.placeData);
                if (!thread.relationNow && parsed.relationNow) setRelation(thread, trimmed(parsed.relationNow), now);
                if (!thread.knowsUser && parsed.knowsUser) thread.knowsUser = { text: trimmed(parsed.knowsUser) };
                const history = trimmed(parsed.history);
                if (history) putNote(thread, { category: '经历', text: history.slice(0, 240) }, 'story-start', now);
                target.storyClean = { phase: 'done', estimate: usage };
            });
            bus.emit('profile-deck:changed', { lifeId, contactId: entry.contactId });
        } catch (error) {
            const cancelled = controller.signal.aborted || error.kind === 'cancelled';
            const failure = cancelled ? fail('STORY_CLEAN_CANCELLED', '剧情整理已取消')
                : fail(error.code ?? (error.kind === 'unconfigured' ? 'SUBAPI_UNCONFIGURED' : 'STORY_CLEAN_FAILED'), error.message);
            await store.mutateSettings(settings => {
                const task = settings.lives?.[lifeId]?.storyClean;
                if (task?.material) Object.assign(task, { phase: cancelled ? 'cancelled' : 'failed', error: failure.code });
            });
            throw failure;
        } finally {
            running.delete(lifeId);
            if (lookup(lifeId)) emit(lifeId);
        }
        return status(lifeId);
    }

    return {
        prepare, clean, status,
        cancel(lifeId) {
            const task = running.get(lifeId);
            task?.controller.abort();
            return !!task;
        },
    };
}
