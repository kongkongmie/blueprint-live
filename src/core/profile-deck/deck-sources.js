import { normalizeProfileDeck } from '../../memory/card-cleaner.js';
import { readStoryContext, readStorySummaries } from '../../memory/context-reader.js';
import { normalizeStoryHistory } from '../../storage/schema.js';
import { LiveError } from '../errors.js';
import { isContactHomeChat } from '../state-view.js';

const STORY_SOURCE_TYPES = new Set(['story_history', 'story_summary']);

export function createDeckSources(deck) {
    const { ctx, host, getComposedState, getSettings, requireOn, currentChatId } = deck;

    /** 显式 id 优先，其余交给当前角色卡认人。 */
    function resolveTarget(contactId, raw) {
        const contacts = getComposedState().contacts;
        if (contactId) return contacts[contactId] ?? null;
        return ctx.api.findCurrentCardContact(raw);
    }

    async function readBook(bookName) {
        requireOn();
        if (typeof host.readWorldBook !== 'function') throw new LiveError('unconfigured', '当前环境读不了世界书');
        const book = await host.readWorldBook(String(bookName ?? ''));
        return { name: String(book?.name ?? bookName), entries: structuredClone(book?.entries ?? []) };
    }

    function getStorySources(contact, chatId, raw) {
        if (!contact || !isContactHomeChat(contact, host.getHomeChatRef?.()) || currentChatId() !== chatId) return [];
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

    const api = {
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
    };
    return { api, resolveTarget, readBook, getStorySources, resolveSources };
}
