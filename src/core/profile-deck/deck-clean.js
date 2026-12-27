import { cardMaterial } from '../../memory/card-import.js';
import { CARD_TOKEN_LIMIT } from '../../memory/card-kind.js';
import {
    assemblePersonaVerbatim, buildCleanPrompt, derivePersonaText, estimateDeckStats,
    CLEAN_SECTIONS, MAX_CARDS, MAX_CONTENT, normalizeCard, normalizeProfileDeck, parseCleanOutput,
} from '../../memory/card-cleaner.js';
import { buildPromptPreview } from '../../apps/prompt-preview.js';
import { applyCleanPlaces, parseCleanPlaces } from '../../memory/story-places.js';
import { memoryWork, setRelation } from '../../memory/notebook.js';
import { buildCleanPlanFromSelection, defaultBookNames, loreKey } from '../../memory/clean-selection.js';
import { readReplyMetadata } from '../../transport/adapters/reply-metadata.js';
import { LiveError, makeAbortReason, normalizeError } from '../errors.js';
import { isContactHomeChat, sameStoryChat } from '../state-view.js';
import { emptyDeck } from './deck-cards.js';

const CLEAN_TIMEOUT_MS = 120_000;

export function createDeckClean(deck, sources, { saveRawPersona }) {
    const { ctx, host, store, kernel, clock, bus, subApi, getSettings, getComposedState, requireOn, currentChatId, api } = deck;
    const { resolveTarget, readBook, getStorySources, resolveSources } = sources;
    const inFlight = new Map();
    const chatState = chatId => { try { return chatId == null ? null : store.getChatState(chatId); } catch { return null; } };

    function rawCharsOf(raw) {
        const fieldChars = (raw?.fields ?? []).reduce((n, f) => n + (f.chars ?? 0), 0);
        const loreChars = (raw?.embeddedBook?.entries ?? []).filter(e => !e.disabled).reduce((n, e) => n + (e.chars ?? 0), 0);
        return fieldChars + loreChars;
    }

    async function callModel({ messages, apiRoute, signal }) {
        const controller = new AbortController();
        const untrack = kernel.requests.track(controller);
        const onCaller = () => controller.abort(signal.reason);
        if (signal?.aborted) controller.abort(signal.reason);
        else signal?.addEventListener?.('abort', onCaller, { once: true });
        const timer = kernel.timers.setTimeout(() => controller.abort(makeAbortReason('TimeoutError', '整理设定超时了')), CLEAN_TIMEOUT_MS);
        const route = apiRoute === 'subapi' ? 'subapi' : 'main';
        try {
            if (controller.signal.aborted) throw controller.signal.reason ?? makeAbortReason('AbortError', '已取消');
            let call;
            if (route === 'main') {
                if (typeof host.generateMain !== 'function') throw new LiveError('unconfigured', '现在没有写正文的模型可用');
                call = Promise.resolve(host.generateMain({ messages, signal: controller.signal, cardClean: true }));
            } else {
                call = subApi.request({ messages, manual: true, purpose: 'live-clean', signal: controller.signal });
            }
            const result = await Promise.race([
                call,
                new Promise((_, reject) => {
                    const fire = () => reject(controller.signal.reason ?? makeAbortReason('AbortError', '已取消'));
                    if (controller.signal.aborted) fire(); else controller.signal.addEventListener('abort', fire, { once: true });
                }),
            ]);
            return {
                text: typeof result === 'string' ? result : String(result?.text ?? result?.content ?? ''),
                truncated: /^(length|max_tokens)$/i.test(readReplyMetadata(result).finishReason ?? ''),
            };
        } catch (error) {
            throw error instanceof LiveError ? error : normalizeError(error, { signal: controller.signal, route });
        } finally {
            kernel.timers.clearTimeout(timer);
            signal?.removeEventListener?.('abort', onCaller);
            untrack();
        }
    }

    async function executeClean(contactId, options) {
        requireOn();
        const {
            selection, retry, preserveExistingLoreCards = true, extractFromPersona = false, signal,
        } = options ?? {};
        let { personaSources = [], extractSources = [], personaMode = 'verbatim' } = retry ?? options ?? {};
        const apiRoute = options?.apiRoute ?? retry?.apiRoute ?? 'main';
        const expectedChatId = retry?.chatId ?? options?.expectedChatId;
        const contact = getComposedState().contacts[contactId];
        if (!contact || contact.isBrain) throw new LiveError('not_found', `没有这个联系人：${contactId}`);
        const chatId = currentChatId();
        const lifeId = store.getLifeId();
        const home = lifeId == null ? host.getHomeChatRef?.() : null;
        const checkTarget = () => {
            requireOn();
            if (signal?.aborted) throw normalizeError(signal.reason ?? makeAbortReason('AbortError', '已取消'), { signal });
            if (store.getLifeId() !== lifeId || (home && !sameStoryChat(home, host.getHomeChatRef?.())) || currentChatId() !== chatId || (expectedChatId != null && String(chatId ?? '') !== String(expectedChatId))) {
                throw new LiveError('rejected', '当前正文已切换，请重新打开选材');
            }
        };
        checkTarget();
        const material = getComposedState().appData;
        const imported = material?.cardImport;
        const raw = lifeId == null ? host.getCardRawSources?.() ?? null : cardMaterial(imported) && { ...cardMaterial(imported), charName: imported.name };
        const worldCard = (material?.cardKind ?? imported?.kind) === 'world';
        const storySources = getStorySources(contact, chatId, raw);
        const warnings = [];
        const booksByName = new Map();
        if (selection) {
            const catalog = api.getCardSourceCatalog(contactId);
            if (!catalog) throw new LiveError('rejected', '现在没有可整理的设定');
            const chosenBooks = [...(selection.loreSelections?.keys?.() ?? [])].map(key => JSON.parse(key)[0]);
            const names = new Set([...defaultBookNames(catalog), ...chosenBooks]);
            const loaded = await Promise.all([...names].map(async name => {
                if (name === catalog.embeddedBook?.name) return [name, catalog.embeddedBook];
                return [name, await readBook(name)];
            }));
            for (const [name, book] of loaded) booksByName.set(name, book);
            ({ personaSources, extractSources } = buildCleanPlanFromSelection(catalog, { ...selection, worldBookCache: booksByName }));
        }
        const persona = await resolveSources(personaSources, raw, warnings, storySources, booksByName);
        const extracts = await resolveSources(extractSources, raw, warnings, storySources, booksByName);
        checkTarget();
        if (selection) personaMode = options.aiPersona === 'yes' || !imported && !persona.length ? 'cleaned' : 'verbatim';
        const sections = retry?.missing ?? (selection ? Object.keys(CLEAN_SECTIONS).filter(key => key !== 'persona' || personaMode === 'cleaned') : undefined);
        const personaText = assemblePersonaVerbatim(persona, { tidy: personaMode === 'tidy' });
        if (personaMode !== 'cleaned' && !retry && personaText.length > MAX_CONTENT) {
            throw new LiveError('rejected', '人设太长，照搬放不下，请改用整理。');
        }
        const charName = contact.name;
        const settings = getSettings();
        const active = store.getPhoneState().threads[contactId];
        // 设定卡组跨档共享，知情边界按档建立。补全旧卡不重置手动编辑或已锁定的词条。
        const userMemory = !retry && active?.kind !== 'group' && (!active?.relationNow || !active?.knowsUser);
        const profile = ctx.api.getPersona(contactId);
        // 没勾进素材的条目只给开头几句，够认出还有哪些主要人物就行
        const used = new Set([...persona, ...extracts].map(s => s.source.type === 'lore' ? JSON.stringify([s.source.book, s.source.uid]) : ''));
        const roster = retry || store.getLifeId() != null ? null : [...booksByName].flatMap(([book, result]) => (Array.isArray(result) ? result : result?.entries ?? [])
            .filter(e => !e.disabled && String(e.content ?? '').trim() && !used.has(JSON.stringify([book, String(e.uid)]))
                && selection?.loreSelections?.get?.(loreKey(book, e.uid)) !== 'ignore')).slice(0, 80)
            .map(e => `${e.title}：${e.content.replace(/\s+/g, ' ').trim().slice(0, 150)}`).join('\n');
        const prompt = buildCleanPrompt({
            userMemory, userPersona: profile.enabled && settings.prompts.layouts.dm.some(b => b.id === 'user_persona' && b.enabled) ? profile.effective : '',
            charName, personaText, personaMode, extractSources: extracts, extractFromPersona: !!(extractFromPersona || sections), settings, sections, roster,
        });
        if (prompt.skipLlm && !personaText.trim()) throw new LiveError('rejected', '没有选任何人设或提炼原料，没有可整理的内容');

        let parsed = { world: '', history: '', relationsMermaid: '', relationsNote: '', chatVoice: '', personaCleaned: '', warnings: [], hasAny: false };
        let missing = [];
        if (!prompt.skipLlm) {

            const { text, truncated } = await memoryWork(bus, 'clean', () => callModel({ messages: prompt.messages, apiRoute, signal }));
            parsed = parseCleanOutput(text, { personaMode, truncated, sections });
            if (truncated || retry) {
                const completed = { persona: parsed.personaCleaned, world: parsed.world, history: parsed.history, relations: parsed.relationsMermaid };
                missing = (sections ?? Object.keys(completed).filter(k => k !== 'persona' || personaMode === 'cleaned'))
                    .filter(key => !completed[key]);
            }
            if (!parsed.hasAny && !missing.length) throw new LiveError('empty', '模型没有给出可用的设定，已保留你原来的设定', { route: apiRoute });
            warnings.push(...parsed.warnings);
        }
        checkTarget(); // 切换正文、关闭或中止时丢弃结果。

        const now = clock.now();
        const personaFinal = parsed.personaCleaned || (retry || (sections && personaMode === 'cleaned') ? '' : personaText);
        const books = [...new Set([...persona, ...extracts].map(s => s.source.book).filter(Boolean))];
        const rawChars = [...persona, ...extracts].reduce((n, s) => n + s.content.length, 0);
        const sourcesOf = list => list.map(s => s.source);

        const out = await store.mutatePhone(state => {
            checkTarget(); // 前面可能还有全局层写入，实际提交草稿时再校验一次。
            const c = state.contacts[contactId];
            if (!c) throw new LiveError('not_found', `没有这个联系人：${contactId}`);
            const old = normalizeProfileDeck(c.profileDeck ?? emptyDeck());
            const oldRelations = old.cards.find(card => card.id === 'card-relations');
            if (parsed.relationsNote && !oldRelations && !parsed.world && !parsed.history && !parsed.relationsMermaid
                && !parsed.chatVoice && !parsed.personaCleaned) {
                throw new LiveError('empty', '模型没有给出可用的设定，已保留你原来的设定', { route: apiRoute });
            }
            const fresh = old.cards.filter(card => preserveExistingLoreCards !== false || !['lore_entry', 'custom'].includes(card.kind));
            const put = (id, card) => {
                if (!card) return;
                const i = fresh.findIndex(x => x.id === id);
                const prev = fresh[i];
                const next = normalizeCard({ ...prev, ...card, id, updatedAt: now }, now);
                if (prev) fresh[i] = next;
                else fresh.push(next);
            };
            put('card-persona', personaFinal.trim() ? {
                kind: 'persona', title: '人设', content: personaFinal, copyMode: personaMode === 'cleaned' && parsed.personaCleaned ? 'cleaned' : 'verbatim',
                sources: sourcesOf(parsed.personaCleaned ? [...persona, ...extracts] : persona),
            } : null);
            put('card-world', parsed.world ? { kind: 'world', title: '轻量世界观', content: parsed.world, copyMode: 'cleaned', sources: sourcesOf(extracts) } : null);
            put('card-history', parsed.history ? { kind: 'history', title: '历史故事', content: parsed.history, sources: sourcesOf(extracts) } : null);
            put('card-relations', parsed.relationsMermaid ? {
                kind: 'relations', title: '人物关系', content: parsed.relationsMermaid, note: parsed.relationsNote || oldRelations?.note || '', copyMode: 'cleaned', sources: sourcesOf(extracts),
            } : null);
            if (!parsed.relationsMermaid && parsed.relationsNote) {
                if (oldRelations) put('card-relations', { note: parsed.relationsNote });
            }
            if (fresh.length > MAX_CARDS) throw new LiveError('rejected', '设定卡组已满，请腾出位置再整理');
            const deck = normalizeProfileDeck({
                version: 1, cleanedAt: now,
                cleanedSource: {
                    chatId: String(chatId ?? ''), charName: String(raw?.charName ?? contact.name), books,
                    apiRoute: apiRoute === 'subapi' ? 'subapi' : 'main', rawChars, outTokens: 0,
                },
                cards: fresh,
                cleanRetry: missing.length ? {
                    missing, chatId: String(chatId ?? ''), apiRoute, personaMode,
                    personaSources: sourcesOf(persona), extractSources: sourcesOf(extracts),
                } : null,
            });
            deck.cleanedSource.outTokens = estimateDeckStats(deck).totalTokens;
            const explicitPlace = /^\s*(?:所在地|居住城市)\s*[:：]\s*([^\n]+)/m.exec(personaText)?.[1];
            applyCleanPlaces(c, parsed.placeData?.location ? parsed.placeData : {
                ...parseCleanPlaces(explicitPlace, ''), places: parsed.placeData?.places,
            });
            const thread = state.threads[contactId];
            if (userMemory && thread && sameStoryChat(c.homeChat, contact.homeChat) && !prompt.skipLlm) {
                if (!thread.relationNow) setRelation(thread, parsed.relationNow, now);
                if (!thread.knowsUser && parsed.knowsUser) thread.knowsUser = { text: parsed.knowsUser };
            }
            c.profileDeck = deck;
            c.loreAuto = false;
            const personaOut = derivePersonaText(deck);
            if (personaOut !== null) c.personaCard = personaOut;
            if (parsed.chatVoice && !String(c.chatVoice ?? '').trim()) c.chatVoice = parsed.chatVoice;
            return structuredClone(deck);
        });
        let people = 0;
        try { if (!retry && store.getLifeId() == null) people = await ctx.lorePeople.remember(parsed.people ?? [], { expectedHome: home, except: [contact.name, contact.remark, raw?.charName, ...(contact.aliases ?? [])] }); }
        catch (error) { ctx.logger?.warn?.('[蓝图Live] 主要人物没存下', error); }
        bus.emit('profile-deck:changed', { contactId });
        bus.emit('contact:changed', { contactId });
        if (worldCard && !missing.length) await store.mutateChat(chat => {
            checkTarget();
            const known = new Map((chat.appData?.storyPeople ?? []).map(person => [person.name, person]));
            for (const person of parsed.people ?? []) if (!known.has(person.name)) known.set(person.name, person);
            known.delete(raw?.charName);
            chat.appData = { ...chat.appData, storyPeople: [...known.values()], worldCards: out.cards.filter(card => ['world', 'history'].includes(card.kind)) };
        }, chatId);
        return { deck: out, warnings, people, worldCard, skippedLlm: !!prompt.skipLlm };
    }

    return {
        getCardCleanProtection: () => host.getToolInputState?.() ?? null,
        // 只读预检，先于草稿消费和消息落库。清洗中并发发送沿用同一请求。
        prepareFirstCardMessage(contactId, pending, loaded = false) {
            if (inFlight.has(contactId)) return inFlight.get(contactId);
            const material = getComposedState().appData?.cardImport;
            const target = getComposedState().contacts[contactId];
            const lifeId = store.getLifeId(), chatId = currentChatId();
            const mightUseCard = material && (!target || target.name === material.name)
                || lifeId == null && (host.getCardRawSources?.()?.boundBooks?.length || host.getCardRawSources?.()?.embeddedBook);
            if (!loaded && mightUseCard && !cardMaterial(material) && ctx.lorePeople) {
                return ctx.lorePeople.fill().catch(() => {}).then(() => {
                    if (store.getLifeId() !== lifeId || currentChatId() !== chatId) throw new LiveError('rejected', '聊天已切换，写好的话会保留');
                    return api.prepareFirstCardMessage(contactId, pending, true);
                });
            }
            if (material && !cardMaterial(material) && target?.name === material.name && !target.profileDeck?.cleanedAt) {
                if (!target.personaCard?.trim()) throw new LiveError('rejected', '读不到原角色卡，请重新导入设定');
                return;
            }
            if (pending?.waitOnly) return;
            const hint = api.shouldPromptCardClean(contactId);
            if (!hint.requiresClean) return;
            const preview = buildPromptPreview(ctx.api, contactId, undefined, pending);
            if (hint.kind === 'world' || Math.max(hint.estRawTokens, preview?.tokens ?? 0) > CARD_TOKEN_LIMIT) {
                throw new LiveError('budget', '请先整理设定，写好的话会保留。', {
                    detail: { type: 'card-clean', chatId: hint.chatId, tokens: Math.max(hint.estRawTokens, preview?.tokens ?? 0), kind: hint.kind },
                });
            }
        },
        shouldPromptCardClean(contactId) {
            const none = { shouldPrompt: false, canClean: false, contactId: null, charName: '', rawChars: 0, estRawTokens: 0 };
            if (!kernel.isEnabled() || store.getLifeId() === 'brain') return none;
            const chatId = currentChatId();
            if (chatId == null && store.getLifeId() == null) return none;
            const material = getComposedState().appData;
            const imported = material?.cardImport;
            const inLife = store.getLifeId() != null;
            const raw = inLife ? imported && { ...imported, charName: imported.name } : host.getCardRawSources?.();
            if (!raw) return none;
            const contact = inLife && !contactId
                ? Object.values(getComposedState().contacts).find(value => value.name === raw.charName && value.cardAvatar === raw.avatar)
                : resolveTarget(contactId, raw);
            if (inLife && !contact) return none;
            const candidate = !contactId && !contact
                ? ctx.api?.getPendingFriends?.().find(friend => friend.name === raw.charName)
                : null;
            if ((contactId && !contact) || (contact && ((inLife ? contact.cardAvatar !== raw.avatar : !isContactHomeChat(contact, host.getHomeChatRef?.())) || contact.name !== raw.charName))) return none;
            const cards = contact?.profileDeck?.cards ?? [];
            const cleanFailed = contact?.profileDeck?.cleanFailed === true;
            const missing = contact?.profileDeck?.cleanRetry?.missing ?? [];
            if (!cleanFailed && !missing.length && ['world', 'history', 'relations'].every(kind => cards.some(card => card.kind === kind && String(card.content ?? '').trim()))) return none;
            const rawChars = rawCharsOf(raw);
            const estRawTokens = (raw.fields ?? []).reduce((n, f) => n + (f.estTokens ?? 0), 0)
                + (raw.embeddedBook?.entries ?? []).filter(e => !e.disabled).reduce((n, e) => n + (e.estTokens ?? 0), 0);
            return {
                shouldPrompt: !cleanFailed && !contact?.profileDeck?.cleanedAt && chatState(chatId)?.cardCleanDismissed !== true,
                requiresClean: !contact?.profileDeck?.rawPersonaOnly && !contact?.profileDeck?.cleanedAt,
                canClean: true, chatId, contactId: contact?.id ?? candidate?.id ?? null, needsContact: !contact, cleanFailed, missing,
                charName: raw.charName, rawChars, estRawTokens: imported?.tokens ?? estRawTokens, kind: material?.cardKind ?? imported?.kind,
            };
        },

        async dismissCardCleanPrompt(expectedChatId) {
            requireOn();
            const chatId = currentChatId();
            if (chatId == null) return;
            if (expectedChatId != null && expectedChatId !== chatId) throw new LiveError('rejected', '当前正文已切换');
            await store.mutateChat(s => { s.cardCleanDismissed = true; }, chatId);
            bus.emit('profile-deck:changed', { contactId: null, dismissed: true });
        },

        async useRawCardPersona(contactId, expectedChatId) {
            requireOn();
            const hint = api.shouldPromptCardClean(contactId);
            if (!hint.cleanFailed || String(hint.chatId ?? '') !== expectedChatId) throw new LiveError('rejected', '请回到原聊天重新打开');
            const imported = cardMaterial(getComposedState().appData?.cardImport);
            const source = imported ?? host.getCardRawSources?.();
            const fields = hint.kind === 'world' ? [] : (source?.fields ?? []).filter(field => /^(?:char_desc|char_personality|description|personality)$/.test(field.id));
            await saveRawPersona(contactId, { fields });
            if (hint.kind === 'world') await store.mutateChat(chat => { chat.appData.worldPersonaOnly = true; }, hint.chatId);
        },
        async runCardClean(contactId, options = {}) {
            if (inFlight.has(contactId)) return inFlight.get(contactId);
            const chatId = currentChatId();
            const lifeId = store.getLifeId();
            const raw = options?.selection ? (lifeId == null ? host.getCardRawSources?.() : getComposedState().appData?.cardImport) : null;
            const first = raw && api.shouldPromptCardClean(contactId).requiresClean;
            const pending = executeClean(contactId, options).catch(async error => {
                if (first && kernel.isEnabled() && store.getLifeId() === lifeId && currentChatId() === chatId && !options.signal?.aborted
                    && (options.expectedChatId == null || String(chatId) === String(options.expectedChatId))) {
                    await saveRawPersona(contactId, raw, { failedOnly: true });
                }
                throw error;
            });
            inFlight.set(contactId, pending);
            try { return await pending; }
            finally { inFlight.delete(contactId); }
        },

        async completeCardClean(contactId, options = {}) {
            const retry = api.getProfileDeck(contactId)?.cleanRetry;
            if (!retry) throw new LiveError('rejected', '没有待补全的设定卡');
            return api.runCardClean(contactId, { ...options, retry });
        },

        estimateProfileDeckTokens(deck) {
            const d = normalizeProfileDeck(deck);
            return estimateDeckStats(d, d.cleanedSource?.rawChars ?? 0);
        },
    };
}
