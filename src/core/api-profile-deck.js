// api 子模块：角色卡设定卡组（profileDeck）。
// 设定卡组保存到全局联系人；首次超量只提示，用户确认后才清洗。
// 总开关关着：任何写操作与清洗一律拒绝，零请求零写盘。
import {
    assemblePersonaVerbatim, buildCleanPrompt, derivePersonaText, estimateDeckStats, loreCardId,
    CLEAN_SECTIONS, MAX_CARDS, normalizeCard, normalizeProfileDeck, parseCleanOutput,
} from '../memory/card-cleaner.js';
import { buildPromptPreview } from '../apps/prompt-preview.js';
import { applyCleanPlaces, parseCleanPlaces } from '../memory/story-places.js';
import { memoryWork, setRelation } from '../memory/notebook.js';
import { buildCleanPlanFromSelection, defaultBookNames, loreKey } from '../memory/clean-selection.js';
import { readReplyMetadata } from '../transport/adapters/reply-metadata.js';
import { LiveError, makeAbortReason, normalizeError } from './errors.js';
import { isContactHomeChat } from './state-view.js';
import { readStoryContext, readStorySummaries } from '../memory/context-reader.js';
import { makeId, normalizeStoryHistory } from '../storage/schema.js';

const OFF_MESSAGE = '蓝图 Live 已关闭';
const CLEAN_TIMEOUT_MS = 120_000;
const STORY_SOURCE_TYPES = new Set(['story_history', 'story_summary']);
const emptyDeck = () => ({ version: 1, cleanedAt: 0, cleanedSource: null, cards: [] });

export function createProfileDeckApi(ctx) {
    const { host, store, kernel, clock, bus, subApi, getSettings, getComposedState } = ctx;
    const inFlight = new Map();

    const requireOn = () => { if (!kernel.isEnabled()) throw new LiveError('rejected', OFF_MESSAGE); };
    const currentChatId = () => host.getChatId?.() ?? null;
    const chatState = chatId => { try { return chatId == null ? null : store.getChatState(chatId); } catch { return null; } };

    /** 显式 id 优先，其余交给当前角色卡认人。 */
    function resolveTarget(contactId, raw) {
        const contacts = getComposedState().contacts;
        if (contactId) return contacts[contactId] ?? null;
        return ctx.api.findCurrentCardContact(raw);
    }

    function rawCharsOf(raw) {
        const fieldChars = (raw?.fields ?? []).reduce((n, f) => n + (f.chars ?? 0), 0);
        const loreChars = (raw?.embeddedBook?.entries ?? []).filter(e => !e.disabled).reduce((n, e) => n + (e.chars ?? 0), 0);
        return fieldChars + loreChars;
    }

    /** 写一张卡组：fn 就地改 deck；统一归一化、同步 personaCard、发事件。 */
    async function mutateDeck(contactId, fn, { forcePersona = false } = {}) {
        requireOn();
        const out = await store.mutatePhone(state => {
            const c = state.contacts[contactId];
            if (!c) throw new LiveError('not_found', `没有这个联系人：${contactId}`);
            const deck = normalizeProfileDeck(c.profileDeck ?? emptyDeck());
            const flags = { forcePersona };
            fn(deck, flags);
            const next = normalizeProfileDeck(deck);
            c.profileDeck = next;
            const persona = derivePersonaText(next);
            c.loreAuto = false; // 用户动过卡组，世界书不再自动覆盖
            if (persona !== null) c.personaCard = persona; // 卡组里有人设卡：personaCard 跟着启用中的人设卡走
            else if (flags.forcePersona) c.personaCard = ''; // 人设卡被显式删光：清空
            return structuredClone(next);
        });
        bus.emit('profile-deck:changed', { contactId });
        return out;
    }

    async function readBook(bookName) {
        requireOn();
        if (typeof host.readWorldBook !== 'function') throw new LiveError('unconfigured', '当前环境读不了世界书');
        const book = await host.readWorldBook(String(bookName ?? ''));
        return { name: String(book?.name ?? bookName), entries: structuredClone(book?.entries ?? []) };
    }

    function getStorySources(contact, chatId, raw) {
        if (!contact || !isContactHomeChat(contact, chatId) || currentChatId() !== chatId) return [];
        if (!contact.homeChat?.chatId && (contact.source !== 'main_card' || contact.name !== raw?.charName)) return [];
        const history = normalizeStoryHistory(getSettings().rules.storyHistory);
        const rows = (host.getChat?.() ?? []).filter(row => row?.chatId == null || String(row.chatId) === String(chatId));
        const metadata = host.getChatMetadata?.(chatId);
        if (currentChatId() !== chatId) return [];
        const { chatHistory } = readStoryContext(rows, { ...history, clean: host.cleanStory, floors: 0, enabled: true });
        const summary = readStorySummaries(rows, metadata, chatId, history.maxHistoryChars, host.cleanStory);
        return [
            { type: 'story_history', title: `正文节选（最近 ${chatHistory.length} 楼）`, content: chatHistory.map(row => `${row.speaker}：${row.text}`).join('\n') },
            { type: 'story_summary', title: '正文大总结', content: summary },
        ].filter(item => item.content).map(item => ({ ...item, chatId: String(chatId) }));
    }

    /** 把 UI 传来的来源（字段 id 字符串 / {type,id,book,uid,title,content}）解析成 { title, content, source }；优先重新读宿主，保证照搬的是原文。 */
    async function resolveSources(list, raw, warnings, storySources = [], bookCache = new Map()) {
        const out = [];
        for (const item of Array.isArray(list) ? list : []) {
            const spec = typeof item === 'string' ? { type: item } : (item ?? {});
            const type = (spec.type && spec.type !== 'field') ? spec.type : (spec.field ?? spec.id ?? spec.type);
            if (STORY_SOURCE_TYPES.has(type)) {
                // 正文只从本次宿主快照取，永远不回退到抽屉缓存或调用方传来的原文。
                const item = storySources.find(row => row.type === type && String(spec.chatId ?? '') === row.chatId);
                if (!item) throw new LiveError('rejected', '设定有变动，请重新打开再选');
                out.push({ title: item.title, content: item.content, source: { type, title: item.title, chatId: item.chatId } });
            } else if (type === 'lore') {
                let entry = null;
                if (spec.book != null && spec.uid != null) {
                    if (!bookCache.has(spec.book)) {
                        let book = null;
                        try { book = (await host.readWorldBook?.(String(spec.book))) ?? null; } catch { book = null; }
                        bookCache.set(spec.book, book);
                    }
                    entry = (bookCache.get(spec.book)?.entries ?? []).find(e => String(e.uid) === String(spec.uid)) ?? null;
                }
                const content = entry?.content ?? spec.content;
                if (!String(content ?? '').trim()) { warnings.push(`世界书条目「${spec.title ?? spec.uid}」读不到内容，已跳过`); continue; }
                const title = String(entry?.title ?? spec.title ?? spec.uid ?? '世界书');
                out.push({ title, content: String(content), source: { type: 'lore', book: String(spec.book ?? ''), uid: String(spec.uid ?? ''), title } });
            } else {
                const field = (raw?.fields ?? []).find(f => f.id === type || f.id === spec.id || f.id === spec.field);
                const content = field?.content ?? spec.content;
                const label = String(field?.label ?? spec.label ?? spec.title ?? type ?? '');
                if (!String(content ?? '').trim()) { warnings.push(`角色卡字段「${label || type}」没有内容，已跳过`); continue; }
                out.push({ title: label, content: String(content), source: { type: field ? field.id : type, title: label } });
            }
        }
        return out;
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

    async function saveRawPersona(contactId, raw) {
        const sources = (raw.fields ?? []).filter(f => f.content?.trim()).map(f => ({
            title: f.label, content: f.content, source: { type: f.id, title: f.label },
        }));
        const content = assemblePersonaVerbatim(sources);
        await store.mutatePhone(state => {
            requireOn();
            const contact = state.contacts[contactId];
            if (!contact) return;
            const deck = normalizeProfileDeck(contact.profileDeck);
            deck.cleanFailed = true;
            if (content) {
                const index = deck.cards.findIndex(c => c.kind === 'persona');
                const card = normalizeCard({
                    id: deck.cards[index]?.id ?? 'card-persona', kind: 'persona', content, copyMode: 'verbatim',
                    sources: sources.map(s => s.source),
                }, clock.now());
                if (index >= 0) deck.cards[index] = card;
                else if (deck.cards.length < MAX_CARDS) deck.cards.unshift(card);
                contact.personaCard = derivePersonaText(deck) ?? content;
            }
            contact.profileDeck = deck;
        });
        bus.emit('profile-deck:changed', { contactId });
    }

    const api = {
        getCardCleanProtection: () => host.getToolInputState?.() ?? null,
        // 只读预检，先于草稿消费和消息落库。清洗中并发发送沿用同一请求。
        prepareFirstCardMessage(contactId, pending) {
            if (inFlight.has(contactId)) return inFlight.get(contactId);
            const hint = api.shouldPromptCardClean(contactId);
            if (!hint.shouldPrompt) return;
            const preview = buildPromptPreview(ctx.api, contactId, undefined, pending);
            if (preview?.tokens > 20_000) {
                throw new LiveError('budget', '这次聊天预计超过 2 万 token，建议先整理设定。', {
                    detail: { type: 'card-clean', chatId: hint.chatId, tokens: preview.tokens },
                });
            }
        },
        shouldPromptCardClean(contactId) {
            const none = { shouldPrompt: false, canClean: false, contactId: null, charName: '', rawChars: 0, estRawTokens: 0 };
            if (!kernel.isEnabled()) return none;
            const chatId = currentChatId();
            if (chatId == null) return none;
            const raw = host.getCardRawSources?.() ?? null;
            if (!raw) return none;
            const contact = resolveTarget(contactId, raw);
            const candidate = !contactId && !contact
                ? ctx.api?.getPendingFriends?.().find(friend => friend.name === raw.charName)
                : null;
            if ((contactId && !contact) || (contact && (!isContactHomeChat(contact, chatId) || contact.name !== raw.charName))) return none;
            const cards = contact?.profileDeck?.cards ?? [];
            const cleanFailed = contact?.profileDeck?.cleanFailed === true;
            const missing = contact?.profileDeck?.cleanRetry?.missing ?? [];
            if (!cleanFailed && !missing.length && ['world', 'history', 'relations'].every(kind => cards.some(card => card.kind === kind && String(card.content ?? '').trim()))) return none;
            const rawChars = rawCharsOf(raw);
            const estRawTokens = (raw.fields ?? []).reduce((n, f) => n + (f.estTokens ?? 0), 0)
                + (raw.embeddedBook?.entries ?? []).filter(e => !e.disabled).reduce((n, e) => n + (e.estTokens ?? 0), 0);
            return {
                shouldPrompt: !cleanFailed && !contact?.profileDeck?.cleanedAt && chatState(chatId)?.cardCleanDismissed !== true,
                canClean: true, chatId, contactId: contact?.id ?? candidate?.id ?? null, needsContact: !contact, cleanFailed, missing,
                charName: raw.charName, rawChars, estRawTokens,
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

        getCardSourceCatalog(contactId) {
            const raw = host.getCardRawSources?.() ?? null;
            const books = host.listWorldBooks?.() ?? { bound: [], all: [] };
            const contact = resolveTarget(contactId, raw);
            if (!raw) {
                const allowPhoneCatalog = !!(contactId && contact?.personaSource === 'phone' && (books.bound?.length || books.all?.length || contact.profileDeck));
                if (!allowPhoneCatalog) return null;
                return {
                    charName: contact.remark || contact.name || '纯手机好友',
                    avatar: '',
                    isGroup: false,
                    chatId: String(currentChatId() ?? ''),
                    fields: [],
                    boundBooks: structuredClone(books.bound ?? []),
                    allBooks: [...(books.all ?? [])],
                    embeddedBook: null,
                    existingDeck: contact.profileDeck ? normalizeProfileDeck(contact.profileDeck) : null,
                };
            }
            return {
                charName: raw.charName, avatar: raw.avatar, isGroup: !!raw.isGroup, chatId: raw.chatId,
                fields: structuredClone(raw.fields ?? []),
                storySources: getStorySources(contact, currentChatId(), raw),
                boundBooks: structuredClone(books.bound ?? []),
                allBooks: [...(books.all ?? [])],
                embeddedBook: raw.embeddedBook ? structuredClone(raw.embeddedBook) : null,
                existingDeck: contact?.profileDeck ? normalizeProfileDeck(contact.profileDeck) : null,
            };
        },

        readWorldBookEntries: bookName => readBook(bookName),

        getProfileDeck(contactId) {
            const c = getComposedState().contacts[contactId];
            return c?.profileDeck ? normalizeProfileDeck(c.profileDeck) : null;
        },

        async saveProfileDeck(contactId, deck) {
            requireOn();
            if (!deck || typeof deck !== 'object') throw new LiveError('rejected', '设定卡组格式不对');
            return mutateDeck(contactId, cur => {
                const next = normalizeProfileDeck(deck);
                if (!deck.cleanedAt && cur.cleanedAt) next.cleanedAt = cur.cleanedAt;
                if (!deck.cleanedSource && cur.cleanedSource) next.cleanedSource = cur.cleanedSource;
                Object.assign(cur, next);
            }, { forcePersona: true }).then(out => { bus.emit('contact:changed', { contactId }); return out; });
        },

        async upsertDeckCard(contactId, card) {
            requireOn();
            if (!card || typeof card !== 'object') throw new LiveError('rejected', '卡片格式不对');
            const now = clock.now();
            return mutateDeck(contactId, deck => {
                const idx = card.id ? deck.cards.findIndex(c => c.id === card.id) : -1;
                if (idx >= 0) deck.cards[idx] = normalizeCard({ ...deck.cards[idx], ...card, updatedAt: now }, now);
                else {
                    const kind = card.kind ?? 'custom';
                    const fresh = normalizeCard({ ...card, id: card.id || (kind === 'custom' ? makeId('card-custom', now) : undefined), updatedAt: now }, now);
                    if (deck.cards.some(c => c.id === fresh.id)) fresh.id = makeId('card-custom', now);
                    deck.cards.push(fresh);
                }
            }).then(out => { bus.emit('contact:changed', { contactId }); return out; });
        },

        async removeDeckCard(contactId, cardId) {
            requireOn();
            return mutateDeck(contactId, (deck, flags) => {
                const i = deck.cards.findIndex(c => c.id === cardId);
                if (i < 0) throw new LiveError('not_found', `没有这张卡：${cardId}`);
                if (deck.cards[i].kind === 'persona') flags.forcePersona = true;
                deck.cards.splice(i, 1);
            }).then(out => { bus.emit('contact:changed', { contactId }); return out; });
        },

        async moveDeckCard(contactId, cardId, dir) {
            requireOn();
            const step = dir === 'up' || dir === -1 ? -1 : (dir === 'down' || dir === 1 ? 1 : 0);
            if (!step) throw new LiveError('rejected', '方向只能是 up / down');
            return mutateDeck(contactId, deck => {
                const i = deck.cards.findIndex(c => c.id === cardId);
                if (i < 0) throw new LiveError('not_found', `没有这张卡：${cardId}`);
                const j = i + step;
                if (j < 0 || j >= deck.cards.length) return;
                [deck.cards[i], deck.cards[j]] = [deck.cards[j], deck.cards[i]];
            });
        },

        async insertLoreEntries(contactId, entries) {
            requireOn();
            const list = (Array.isArray(entries) ? entries : []).filter(e => e && e.book != null && e.uid != null);
            const now = clock.now();
            return mutateDeck(contactId, deck => {
                for (const e of list) {
                    const book = String(e.book), uid = String(e.uid);
                    const title = String(e.title ?? '').trim() || String(e.keys?.[0] ?? '') || `条目 ${uid}`;
                    const loreRef = { book, uid, keys: (Array.isArray(e.keys) ? e.keys : []).map(String).filter(Boolean), constant: !!e.constant };
                    const at = deck.cards.findIndex(c => c.loreRef && c.loreRef.book === book && String(c.loreRef.uid) === uid);
                    if (at >= 0) {
                        Object.assign(deck.cards[at], { title, content: String(e.content ?? ''), loreRef, updatedAt: now });
                        deck.cards[at].sources = [{ type: 'lore', book, uid, title }];
                    } else {
                        deck.cards.push(normalizeCard({
                            id: loreCardId(book, uid), kind: 'lore_entry', title, content: String(e.content ?? ''), copyMode: 'verbatim',
                            enabled: true, sources: [{ type: 'lore', book, uid, title }], loreRef, updatedAt: now,
                        }, now));
                    }
                }
            });
        },

        async refreshLoreCard(contactId, cardId) {
            requireOn();
            const deck = api.getProfileDeck(contactId);
            const card = deck?.cards.find(c => c.id === cardId);
            if (!card) throw new LiveError('not_found', `没有这张卡：${cardId}`);
            if (!card.loreRef) throw new LiveError('rejected', '这张卡不是世界书条目，没有可刷新的来源');
            const book = await readBook(card.loreRef.book);
            const entry = book.entries.find(e => String(e.uid) === String(card.loreRef.uid));
            if (!entry) throw new LiveError('not_found', `世界书「${card.loreRef.book}」里已经没有这个条目了`);
            const now = clock.now();
            return mutateDeck(contactId, d => {
                const t = d.cards.find(c => c.id === cardId);
                if (!t) throw new LiveError('not_found', `没有这张卡：${cardId}`);
                t.content = String(entry.content ?? '');
                if (entry.title) t.title = String(entry.title);
                t.loreRef = { ...t.loreRef, keys: (entry.keys ?? []).map(String), constant: !!entry.constant };
                t.updatedAt = now;
            });
        },

        async runCardClean(contactId, options = {}) {
            if (inFlight.has(contactId)) return inFlight.get(contactId);
            const chatId = currentChatId();
            const raw = options?.selection ? host.getCardRawSources?.() : null;
            const first = raw && contactId === ctx.api.findCurrentCardContact(raw)?.id && !api.getProfileDeck(contactId)?.cleanedAt;
            const pending = executeClean(contactId, options).catch(async error => {
                if (first && kernel.isEnabled() && currentChatId() === chatId
                    && (options.expectedChatId == null || String(chatId) === String(options.expectedChatId))) {
                    await saveRawPersona(contactId, raw);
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

    async function executeClean(contactId, options) {
        requireOn();
        const {
            selection, retry, preserveExistingLoreCards = true, extractFromPersona = false, signal,
        } = options ?? {};
        let { personaSources = [], extractSources = [], personaMode = 'verbatim' } = retry ?? options ?? {};
        const apiRoute = options?.apiRoute ?? retry?.apiRoute ?? 'main';
        const expectedChatId = retry?.chatId ?? options?.expectedChatId;
        const contact = getComposedState().contacts[contactId];
        if (!contact) throw new LiveError('not_found', `没有这个联系人：${contactId}`);
        const chatId = currentChatId();
        const checkTarget = () => {
            requireOn();
            if (signal?.aborted) throw normalizeError(signal.reason ?? makeAbortReason('AbortError', '已取消'), { signal });
            if (currentChatId() !== chatId || (expectedChatId != null && String(chatId ?? '') !== String(expectedChatId))) {
                throw new LiveError('rejected', '当前正文已切换，请重新打开选材');
            }
        };
        checkTarget();
        const raw = host.getCardRawSources?.() ?? null;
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
        if (selection) personaMode = persona.length ? 'verbatim' : 'cleaned';
        const sections = retry?.missing ?? (selection ? Object.keys(CLEAN_SECTIONS).filter(key => key !== 'persona' || personaMode === 'cleaned') : undefined);
        const personaText = assemblePersonaVerbatim(persona, { tidy: personaMode === 'tidy' });
        const charName = contact.remark || contact.name;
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
            if (userMemory && thread && c.homeChat?.chatId === contact.homeChat?.chatId && !prompt.skipLlm) {
                if (!thread.relationNow) setRelation(thread, parsed.relationNow, now);
                if (!thread.knowsUser && parsed.knowsUser) thread.knowsUser = { text: parsed.knowsUser };
                if (parsed.relationNow || parsed.knowsUser) thread.autoNotes ??= true;
            }
            c.profileDeck = deck;
            c.loreAuto = false;
            const personaOut = derivePersonaText(deck);
            if (personaOut !== null) c.personaCard = personaOut;
            if (parsed.chatVoice && !String(c.chatVoice ?? '').trim()) c.chatVoice = parsed.chatVoice;
            return structuredClone(deck);
        });
        let people = 0;
        try { if (!retry && store.getLifeId() == null) people = await ctx.lorePeople.remember(parsed.people ?? [], { except: [contact.name, contact.remark, raw?.charName, ...(contact.aliases ?? [])] }); }
        catch (error) { ctx.logger?.warn?.('[蓝图Live] 主要人物没存下', error); }
        bus.emit('profile-deck:changed', { contactId });
        bus.emit('contact:changed', { contactId });
        return { deck: out, warnings, people, skippedLlm: !!prompt.skipLlm };
}
return api;
}
