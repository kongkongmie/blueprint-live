import { cardMaterial } from '../../memory/card-import.js';
import { normalizeProfileDeck } from '../../memory/card-cleaner.js';
import { readStoryContext, readStorySummaries } from '../../memory/context-reader.js';
import { normalizeStoryHistory } from '../../storage/schema.js';
import { LiveError } from '../errors.js';
import { rememberStoryCardHolders } from '../card-contacts.js';
import { sameStoryChat } from '../story-chat-key.js';
import { isContactHomeChat } from '../state-view.js';

const MAX_SUMMARY_CHARS = 40_000;
/** 每楼摘要由旧到新，一楼一行。 */
export const floorSummaries = recent => [...recent].reverse().map(({ fm }) => [fm.time, fm.scene, fm.plot || fm.anchor].filter(Boolean).join('｜')).filter(Boolean).join('\n');
/** 正文节选。用户说的话写「用户」，免得模型把 TA 当成角色。 */
export const historyText = rows => rows.map(row => `${row.isUser ? '用户' : row.speaker}：${row.text}`).join('\n');

const STORY_SOURCE_TYPES = new Set(['story_history', 'story_summary']);

export function createDeckSources(deck) {
    const { ctx, host, store, bus, getComposedState, getSettings, requireOn, currentChatId } = deck;

    /** 显式 id 优先，其余交给当前角色卡认人。 */
    function resolveTarget(contactId, raw) {
        const contacts = getComposedState().contacts;
        if (contactId) return contacts[contactId]?.isBrain ? null : contacts[contactId] ?? null;
        return ctx.api.findCurrentCardContact(raw);
    }

    async function readBook(bookName) {
        requireOn();
        if (store.getLifeId() != null) {
            const entries = cardMaterial(getComposedState().appData?.cardImport)?.entries ?? [];
            const selected = entries.filter(entry => entry.book === bookName);
            if (selected.length || bookName === '__embedded__') return { name: bookName, entries: selected };
        }
        if (typeof host.readWorldBook !== 'function') throw new LiveError('unconfigured', '当前环境读不了世界书');
        const book = await host.readWorldBook(String(bookName ?? ''));
        return { name: String(book?.name ?? bookName), entries: structuredClone(book?.entries ?? []) };
    }

    function getStorySources(contact, chatId, raw) {
        if (store.getLifeId() != null || currentChatId() !== chatId || (contact ? !isContactHomeChat(contact, host.getHomeChatRef?.()) : !raw)) return [];
        if (contact && !contact.homeChat?.chatId && (contact.source !== 'main_card' || contact.name !== raw?.charName)) return [];
        const history = normalizeStoryHistory(getSettings().rules.storyHistory);
        const rows = (host.getChat?.() ?? []).filter(row => row?.chatId == null || String(row.chatId) === String(chatId));
        const metadata = host.getChatMetadata?.(chatId);
        if (currentChatId() !== chatId) return [];
        const { chatHistory, recent } = readStoryContext(rows, { ...history, clean: host.cleanStory, floors: Infinity, enabled: true });
        const mega = readStorySummaries(rows, metadata, chatId, history.maxHistoryChars, host.cleanStory);
        const floors = floorSummaries(recent).slice(-MAX_SUMMARY_CHARS);
        const summary = [mega, floors].filter(Boolean).join('\n');
        return [
            { type: 'story_history', title: `正文节选（最近 ${chatHistory.length} 楼）`, content: historyText(chatHistory) },
            { type: 'story_summary', title: floors ? '正文大总结与每楼摘要' : '正文大总结', content: summary },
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
                        try { book = await readBook(String(spec.book)); } catch { book = null; }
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

    const api = {
        async setCardKind(expectedChatId, kind, expectedLifeId = store.getLifeId()) {
            requireOn();
            const chatId = currentChatId();
            const lifeId = store.getLifeId();
            if (lifeId !== expectedLifeId || String(chatId ?? '') !== expectedChatId || !['world', 'person', 'people'].includes(kind)) throw new LiveError('rejected', '角色卡已切换，请重新打开');
            const home = lifeId == null ? host.getHomeChatRef?.() : null;
            const written = await store.mutateChat(chat => {
                if (currentChatId() !== chatId || store.getLifeId() !== lifeId || !chat.appData?.cardImport
                    || (home && !sameStoryChat(home, host.getHomeChatRef?.()))) throw new LiveError('rejected', '角色卡已切换，请重新打开');
                chat.appData.cardKind = kind;
                return structuredClone(chat.appData);
            }, chatId);
            if (home && sameStoryChat(home, host.getHomeChatRef?.())) await rememberStoryCardHolders(store.story, home, written);
            bus.emit('profile-deck:changed', {});
            bus.emit('contact:changed', { source: 'card-kind' });
        },
        /** 认错了：这张卡其实就是一个人。 */
        markSinglePerson: () => api.setCardKind(String(currentChatId() ?? ''), 'person'),
        getCardSourceCatalog(contactId) {
            if (getComposedState().contacts[contactId]?.isBrain) return null;
            const appData = getComposedState().appData;
            const imported = appData?.cardImport;
            const kind = appData?.cardKind ?? imported?.kind;
            const rawImport = cardMaterial(imported);
            if (store.getLifeId() != null && imported && !rawImport) return null;
            if (store.getLifeId() != null && rawImport) {
                const contact = getComposedState().contacts[contactId];
                const allBooks = [...new Set(rawImport.entries.map(entry => entry.book))];
                return { kind, lifeId: store.getLifeId(), charName: contact?.name, chatId: String(currentChatId() ?? ''), fields: rawImport.fields,
                    boundBooks: allBooks.map(name => ({ name, label: name === '__embedded__' ? '卡内嵌世界书' : name })), allBooks: [...new Set([...allBooks, ...(host.listWorldBooks?.().all ?? [])])],
                    existingDeck: contact?.profileDeck ?? null };
            }
            const raw = host.getCardRawSources?.() ?? null;
            const books = host.listWorldBooks?.() ?? { bound: [], all: [] };
            const contact = resolveTarget(contactId, raw);
            if (!raw) {
                const allowPhoneCatalog = !!(contactId && contact?.personaSource === 'phone' && (books.bound?.length || books.all?.length || contact.profileDeck));
                if (!allowPhoneCatalog) return null;
                return {
                    kind, charName: contact.name || '纯手机好友',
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
                kind, lifeId: null, charName: raw.charName, avatar: raw.avatar, isGroup: !!raw.isGroup, chatId: raw.chatId,
                fields: structuredClone(raw.fields ?? []),
                storySources: getStorySources(contact, currentChatId(), raw),
                boundBooks: structuredClone(books.bound ?? []),
                allBooks: [...(books.all ?? [])],
                embeddedBook: raw.embeddedBook ? structuredClone(raw.embeddedBook) : null,
                existingDeck: contact?.profileDeck ? normalizeProfileDeck(contact.profileDeck) : null,
            };
        },

        readWorldBookEntries: bookName => readBook(bookName),
    };
    return { api, resolveTarget, readBook, getStorySources, resolveSources };
}
