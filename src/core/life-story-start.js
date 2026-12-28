import { buildCleanRequest, STORY_SECTIONS } from '../memory/clean/prompt.js';
import { parseClean } from '../memory/clean/parse.js';
import { MAX_CONTENT } from '../memory/card-cleaner.js';
import { readCardImport } from '../memory/card-import.js';
import { cardNameIsHolder } from '../memory/card-kind.js';
import { readStoryContext } from '../memory/context-reader.js';
import { readName } from '../memory/lore-people.js';
import { setRelation } from '../memory/notebook.js';
import { CLEAN_TIMEOUT_MS, isCut } from './profile-deck/clean-request.js';
import { netFor, otherNetContacts } from './profile-deck/clean-net.js';
import { cardKey } from './profile-deck/clean-target.js';
import { floorSummaries, historyText } from './profile-deck/deck-sources.js';
import { loadDossierKit } from './profile-deck/dossier-kit.js';
import { mergeStoryPeople, sameName, writePersonas } from './profile-deck/first-write.js';

const MAX_SUMMARY_CHARS = 40_000;
const FIELD_NAMES = { char_desc: '角色描述', description: '角色描述', char_personality: '性格', personality: '性格', char_scenario: '场景', scenario: '场景', char_first_mes: '开场白', first_mes: '开场白', char_mes_example: '对话示例', mes_example: '对话示例' };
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
        const request = buildCleanRequest({ settings, charName: name, sources: material.sources, sections: STORY_SECTIONS });
        if (!request.messages.length) throw fail('STORY_EMPTY', '这段聊天没有可整理的剧情');
        return request;
    }
    const estimate = request => ({ inputTokens: request.tokens });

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
            ...rules, clean: host.cleanStory, floors: Infinity, historyFloors: Math.max(8, rules.historyFloors), enabled: true, chatId, summaryMetadata: metadata,
        });
        const plot = [
            { title: '正文大总结与每楼摘要', content: trimmed(story.megaTail + '\n' + floorSummaries(story.recent).slice(-MAX_SUMMARY_CHARS)) },
            { title: '最近正文节选', content: historyText(story.chatHistory).slice(-max) },
        ].filter(item => item.content);
        if (!plot.length) throw fail('STORY_EMPTY', '这段聊天没有可整理的剧情');
        const imported = await readCardImport(host, card);
        requireRoute();
        const sources = [
            ...imported.fields.map(field => ({ title: FIELD_NAMES[field.id] ?? field.label ?? field.id, content: field.content, source: { type: field.id } })),
            ...imported.entries.map(entry => ({ title: String(entry.title || entry.uid), content: entry.content, source: { type: 'lore', book: String(entry.book ?? ''), uid: String(entry.uid ?? '') } })),
            ...plot,
        ].filter(item => trimmed(item.content));
        const material = { persona: trimmed(card.description).slice(0, MAX_CONTENT), sources };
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
        const name = life.source.reference.name, request = build(name, entry.material, getSettings());
        const usage = estimate(request);
        if (confirm !== true) return { ...status(lifeId), estimate: usage };
        requireRoute();
        const controller = new AbortController();
        running.set(lifeId, { controller, estimate: usage, progress: 'requesting' });
        const check = () => {
            kernel.guard();
            controller.signal.throwIfAborted();
            if (!lookup(lifeId)) throw fail('LIFE_MISSING', '这段人生已不存在');
        };
        let netMatches = [];
        try {
            emit(lifeId);
            const kit = await loadDossierKit(), appData = life.chat?.appData;
            check();
            const timeoutMs = Math.max(CLEAN_TIMEOUT_MS, getSettings().api?.requestTimeoutMs ?? 0);
            const reply = await subApi.request({ messages: request.messages, purpose: 'live-clean', priority: 'interactive', manual: false, signal: controller.signal, timeoutMs });
            const truncated = isCut(reply), holder = !!appData?.cardImport && cardNameIsHolder(appData), own = readName(name) ?? { name, aliases: [] };
            const main = holder ? null : { name: own.name, aliases: [...new Set([name, ...own.aliases])].filter(alias => alias !== own.name) };
            const parsed = parseClean(reply.text, { ...request, sections: STORY_SECTIONS, truncated, main, holders: holder ? [name] : [],
                userNames: [life.phone.user?.displayName, host.getUserName?.()].filter(Boolean), parseGraph: kit.parseGraph });
            if (truncated || !parsed.hasAny) throw fail('STORY_CLEAN_FAILED', '剧情整理没有写完整，原来的人设没动');
            check();
            running.get(lifeId).progress = 'saving';
            emit(lifeId);
            await store.mutateSettings(settings => {
                check();
                const target = settings.lives[lifeId];
                const contact = target.phone.contacts[entry.contactId];
                const thread = target.phone.threads[entry.contactId];
                if (!contact || !thread) throw fail('CONTACT_MISSING', '人生里的联系人已不存在');
                const now = clock.now(), { avatar } = target.source.reference, key = cardKey({ avatar, charName: name });
                const oldCard = target.phone.cardFiles?.[key], dossiers = target.chat.appData?.dossiers;
                const netId = netFor({ lifeId, dossiers, cardKey: key, contact });
                const next = kit.applyFirst({ card: oldCard, dossier: dossiers?.[netId], cardKey: key, netId, name, now,
                    fingerprint: target.chat.appData?.cardImport?.fingerprint ?? '', cursor: { floor: 0, serial: now } }, parsed);
                (target.phone.cardFiles ??= {})[key] = next.card;
                writePersonas(target.phone, { target: { lifeId, netId, raw: { avatar }, contact, chatId: target.source.reference.chatId, name }, card: next.card, oldCard,
                    placeData: parsed.placeData, sources: request.sources.map(item => item.source).filter(Boolean), apiRoute: 'subapi', missing: [], now });
                target.chat.appData = { ...target.chat.appData, dossiers: { ...dossiers, [netId]: next.dossier },
                    storyPeople: mergeStoryPeople(target.chat.appData?.storyPeople, parsed.people.filter(person => !main || !sameName(person, main)), next.card, netId),
                    ...(holder && { worldPersonaOnly: true }) };
                if (!thread.relationNow && parsed.relationNow) setRelation(thread, trimmed(parsed.relationNow), now);
                if (!thread.knowsUser && parsed.knowsUser) thread.knowsUser = { text: trimmed(parsed.knowsUser) };
                target.storyClean = { phase: 'done', estimate: usage };
                netMatches = kit.matchNets(parsed, otherNetContacts(target.phone.contacts, netId), target.chat.appData.dossiers, { netId, cardKey: key, denied: target.chat.appData.netDenied });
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
        return { ...status(lifeId), netMatches };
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
