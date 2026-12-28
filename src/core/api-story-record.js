// api 子模块：「记入剧情」与纪事进喵喵大总结的对账（规则见 memory/story-record.js 顶部注释）。
// 写正文只经 host.appendStoryNote（当前聊天、失败保旧）；写纪事只经 store.mutatePhone（串行写队列）。
// 总开关关：模块不激活、不监听、不写；api 调用直接拒绝。
import { shownName } from './names.js';
import { canQuote, messageLine, describeMessagePlain } from '../memory/message-format.js';
import { buildRecordMessage, buildRecordText, messageRecorded, recordableChronicles, reconcileRecords, RECORD_MAX, scanRecordedFloors } from '../memory/story-record.js';
import { createChronicle } from '../memory/agreements.js';
import { LiveError } from './errors.js';
import { feedMemories, visiblePosts } from '../social/feed-store.js';
import { isContactHomeChat, sameStoryChat } from './state-view.js';

const MARK_MAX = 240;
const MEOW_EVENTS = ['meow-large-summary-state', 'mewo-large-summary-state'];

export function createStoryRecordModule(ctx) {
    const { host, store, kernel, clock, bus, getComposedState, logger } = ctx;
    let offs = [];
    let syncing = null;

    const requireChat = () => {
        if (!kernel.isEnabled()) throw new LiveError('rejected', '蓝图 Live 已关闭');
        const chatId = host.getChatId?.();
        if (chatId == null || !ctx.isStoryChat() || !ctx.inStoryPhone()) throw new LiveError('rejected', '请先打开剧情手机');
        if (typeof host.appendStoryNote !== 'function') throw new LiveError('rejected', '当前环境不能写入正文');
        const floor = ctx.floor?.status?.();
        if (floor?.generating) throw new LiveError('rejected', '正文正在生成，等它写完再记');
        if (floor?.historical) throw new LiveError('rejected', '正在回看历史楼，回到最新楼才能记');
        return chatId;
    };

    function markTarget(contactId) {
        const chatId = requireChat();
        const view = getComposedState(chatId);
        const contact = view.contacts?.[contactId];
        if (!contact || contact.isBrain || contact.kind === 'group') throw new LiveError('rejected', '找不到这个联系人');
        if (contact.personaSource === 'phone') throw new LiveError('rejected', '纯手机好友不在正文世界里，不能记入剧情');
        if (contact.homeChat && !sameStoryChat(contact.homeChat, host.getHomeChatRef?.())) throw new LiveError('rejected', `请先切回${shownName(contact)}所在的聊天`);
        return { chatId, view, contact };
    }
    // 撤回的消息不写进正文，免得把没看见的原话漏出去。
    function pickMessages(view, contactId, msgIds) {
        const msgs = (view.threads?.[contactId]?.hotMessages ?? [])
            .filter(m => msgIds.includes(m.id) && canQuote(m) && describeMessagePlain(m) && !m.draft);
        if (!msgs.length) throw new LiveError('rejected', '没有选中可记入的消息');
        return msgs;
    }
    const markText = (contact, msgs) => ('手机里说过：' + msgs.map(m =>
        messageLine(m, contact.name, host.getUserName?.() || '用户').trim()).join(' / ')).slice(0, MARK_MAX);

    /** 对账当前聊天：被大总结隐藏的 → 已收录；楼层没了的 → 可重新记入。返回变更条数。 */
    async function sync() {
        if (!ctx.isStoryChat() || !kernel.isEnabled()) return { summarized: 0, cleared: 0 };
        if (syncing) return syncing;
        syncing = (async () => {
            const chatId = host.getChatId?.();
            if (chatId == null) return { summarized: 0, cleared: 0 };
            const phone = store.getPhoneState();
            const plan = reconcileRecords(phone.chronicles ?? [], scanRecordedFloors(host.getChat?.() ?? []), { chatId, now: clock.now() });
            if (!plan.summarized.length && !plan.cleared.length) return { summarized: 0, cleared: 0 };
            await store.mutatePhone(p => {
                for (const s of plan.summarized) {
                    const c = p.chronicles.find(x => x.id === s.id);
                    if (c && !c.summarizedInMega?.done) c.summarizedInMega = { done: true, savedAt: s.savedAt, batchId: s.batchId };
                }
                for (const id of plan.cleared) {
                    const c = p.chronicles.find(x => x.id === id);
                    if (c && !c.summarizedInMega?.done && sameStoryChat(c.storyRecord, host.getHomeChatRef?.())) delete c.storyRecord;
                }
            });
            bus.emit('chronicle:changed', { status: 'story-record', summarized: plan.summarized.length, cleared: plan.cleared.length });
            return { summarized: plan.summarized.length, cleared: plan.cleared.length };
        })();
        try { return await syncing; } finally { syncing = null; }
    }

    async function writeFloor(chatId, chronicles) {
        const view = getComposedState(chatId);
        const text = buildRecordText(chronicles, { contacts: view.contacts, userName: host.getUserName?.() ?? '' });
        const now = clock.now();
        const ids = chronicles.map(c => c.id);
        const floor = await host.appendStoryNote(chatId, buildRecordMessage({ text, chronicleIds: ids, now, sendDate: new Date(now).toISOString() }));
        await store.mutatePhone(p => {
            for (const c of p.chronicles) if (ids.includes(c.id)) c.storyRecord = { ...host.getHomeChatRef?.(), chatId, floor, recordedAt: now };
        });
        bus.emit('chronicle:changed', { status: 'recorded', chronicleIds: ids, floor });
        return { floor, chronicleIds: ids, text };
    }

    // 动态留在当前正文，按楼层标签判重，不复制到全局纪事或其他正文。
    function recordable(chatId) {
        const view = getComposedState(chatId);
        const records = recordableChronicles(view, { chatId });
        // 同层动态已写进楼层 phone 摘要，不再另记成纪事。
        if (view.worldMode === 'parallel' || view.floor || !view.feed?.posts.length) return records;
        const present = Object.values(view.contacts).filter(c => isContactHomeChat(c, host.getHomeChatRef?.() ?? null)).map(c => c.id);
        const scan = scanRecordedFloors(host.getChat?.());
        const posts = visiblePosts(view, present).filter(p => !p.author.contactId || present.includes(p.author.contactId));
        for (const { id, text, createdAt, post } of feedMemories(posts, undefined, view.feed)) {
            if (scan.has(id)) continue;
            records.push({ id, text, createdAt, source: 'feed', status: 'active', visibility: 'private',
                knowerIds: post.app === 'moments' ? present : [], homeChatId: chatId });
        }
        return records;
    }

    const api = {
        /** 当前正文里可以「记入剧情」的纪事（跨卡 / 纯手机 / 平行未勾选的都不在内）。 */
        getRecordableChronicles() {
            const chatId = host.getChatId?.();
            if (chatId == null || !ctx.isStoryChat() || !ctx.inStoryPhone()) return [];
            return recordable(chatId);
        },
        /** 记入剧情：不传 ids = 全部可记的（最多 RECORD_MAX 条）。只记可见范围内的，越权 id 静默忽略。 */
        async recordToStory(chronicleIds = null) {
            const chatId = requireChat();
            await sync();
            let list = recordable(chatId);
            if (Array.isArray(chronicleIds)) list = list.filter(c => chronicleIds.includes(c.id));
            list = list.slice(-RECORD_MAX);
            if (!list.length) throw new LiveError('rejected', '没有可以记入剧情的纪事');
            return writeFloor(chatId, list);
        },
        /** 长按菜单要不要出「记入剧情」。 */
        canMarkForStory(contactId) {
            try { return !!markTarget(contactId); } catch { return false; }
        },
        /** 写进正文之前给用户看的那句话；recorded = 正文里已经有这一条。 */
        previewStoryMark(contactId, msgId) {
            const { chatId, contact, view } = markTarget(contactId);
            return { text: markText(contact, pickMessages(view, contactId, [msgId])), name: shownName(contact),
                recorded: messageRecorded(host.getChat?.(), msgId), chatId };
        },
        /** 从 TA 手机里截的一条，写进正文之前先看的那句话。 */
        previewStoryClip(contactId, ref) {
            const { chatId, contact } = markTarget(contactId), card = ctx.peek.api.card(contactId, ref);
            if (!card) throw new LiveError('rejected', '这一条已经不在 TA 的手机里了');
            return { text: `在${contact.name}的手机里看到（${card.app}）：${card.text}`.slice(0, MARK_MAX), name: shownName(contact), recorded: false, chatId };
        },
        /** 把手机消息写成正文末尾的一条旁白。先写正文，写成了才记纪事，失败不留半条。不传 msgIds 就只写 text 这句。 */
        async markMessagesForStory(contactId, msgIds = [], { text, chatId: expected } = {}) {
            const { chatId, contact, view } = markTarget(contactId);
            if (expected != null && expected !== chatId) throw new LiveError('rejected', '聊天已切换，这次没有写入');
            const msgs = !msgIds.length && text != null ? [] : pickMessages(view, contactId, msgIds);
            const body = text == null ? markText(contact, msgs) : String(text).replace(/\s+/g, ' ').trim().slice(0, MARK_MAX);
            if (!body) throw new LiveError('rejected', '写一句要记下的事');
            const now = clock.now(), ids = msgs.map(m => m.id);
            const record = createChronicle({ now, text: body, contactId, source: 'user_marked', msgId: ids[0], homeChatId: chatId });
            if (ids.length) record.sourceMsgRange = { fromMsgId: ids[0], toMsgId: ids.at(-1) };
            if (view.worldMode === 'parallel') record.parallelAllowedInStory = true;
            const note = buildRecordText([record], { contacts: view.contacts, userName: host.getUserName?.() ?? '' });
            const floor = await host.appendStoryNote(chatId, buildRecordMessage({ text: note, chronicleIds: [record.id], msgIds: ids, now, sendDate: new Date(now).toISOString() }));
            record.storyRecord = { ...host.getHomeChatRef?.(), chatId, floor, recordedAt: now };
            await store.mutatePhone(p => {
                p.chronicles.push(record);
                for (const m of p.threads?.[contactId]?.hotMessages ?? []) if (ids.includes(m.id)) m.markedForStory = true;
            });
            bus.emit('chronicle:changed', { status: 'recorded', chronicleIds: [record.id], floor });
            return { floor, chronicleIds: [record.id], text: note };
        },
        syncStoryRecords: () => sync(),
    };

    const module = {
        id: 'story-record',
        activate() {
            const run = () => { sync().catch(e => logger?.warn?.('[蓝图Live] 纪事对账失败', e)); };
            const t = host.eventTypes ?? {};
            for (const ev of [t.CHAT_CHANGED, t.MESSAGE_DELETED, t.MESSAGE_SWIPED].filter(Boolean)) offs.push(host.on(ev, run));
            const win = host.window;
            if (win?.addEventListener) {
                // 喵喵大总结状态变化（busy → 空闲）时它可能刚隐藏完旧楼层
                for (const ev of MEOW_EVENTS) { win.addEventListener(ev, run); offs.push(() => win.removeEventListener(ev, run)); }
            }
        },
        deactivate() { for (const off of offs) off?.(); offs = []; },
        dispose() { for (const off of offs) off?.(); offs = []; },
    };

    return { api, module, sync };
}
