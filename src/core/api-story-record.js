// api 子模块：「记入剧情」与纪事进喵喵大总结的对账（规则见 memory/story-record.js 顶部注释）。
// 写正文只经 host.appendStoryNote（当前聊天、失败保旧）；写纪事只经 store.mutatePhone（串行写队列）。
// 总开关关：模块不激活、不监听、不写；api 调用直接拒绝。
import { messageLine, describeMessagePlain } from '../memory/message-format.js';
import { buildRecordMessage, buildRecordText, recordableChronicles, reconcileRecords, RECORD_MAX, scanRecordedFloors } from '../memory/story-record.js';
import { createChronicle } from '../memory/agreements.js';
import { LiveError } from './errors.js';
import { feedMemories, visiblePosts } from '../social/feed-store.js';
import { isContactHomeChat } from './state-view.js';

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
        return chatId;
    };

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
                    if (c && !c.summarizedInMega?.done && c.storyRecord?.chatId === chatId) delete c.storyRecord;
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
            for (const c of p.chronicles) if (ids.includes(c.id)) c.storyRecord = { chatId, floor, recordedAt: now };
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
        const present = Object.values(view.contacts).filter(c => isContactHomeChat(c, chatId)).map(c => c.id);
        const scan = scanRecordedFloors(host.getChat?.());
        const posts = visiblePosts(view, present).filter(p => !p.author.contactId || present.includes(p.author.contactId));
        for (const { id, text, createdAt, post } of feedMemories(posts)) {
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
        /** 长按消息「记入剧情」：把这几条手机消息记成一条纪事并立刻写进正文。 */
        async markMessagesForStory(contactId, msgIds = []) {
            const chatId = requireChat();
            const view = getComposedState(chatId);
            const contact = view.contacts?.[contactId];
            if (!contact) throw new LiveError('rejected', '找不到这个联系人');
            if (contact.personaSource === 'phone') throw new LiveError('rejected', '纯手机好友不在正文世界里，不能记入剧情');
            if (contact.homeChat?.chatId && contact.homeChat.chatId !== chatId) throw new LiveError('rejected', `请先切回${contact.name}所在的聊天`);
            const me = host.getUserName?.() || '用户';
            const chr = await store.mutatePhone(p => {
                const msgs = (p.threads?.[contactId]?.hotMessages ?? [])
                    .filter(m => msgIds.includes(m.id) && describeMessagePlain(m) && !m.draft);
                if (!msgs.length) throw new LiveError('rejected', '没有选中可记入的消息');
                const text = msgs.map(m => messageLine(m, contact.remark || contact.name, me).trim()).join(' / ').slice(0, 240);
                const record = createChronicle({ now: clock.now(), text: `手机里说过：${text}`, contactId, source: 'user_marked', msgId: msgs[0].id, homeChatId: chatId });
                record.sourceMsgRange = { fromMsgId: msgs[0].id, toMsgId: msgs.at(-1).id };
                if (view.worldMode === 'parallel') record.parallelAllowedInStory = true;
                p.chronicles.push(record);
                for (const msg of msgs) msg.markedForStory = true;
                return record;
            });
            return writeFloor(chatId, [chr]);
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
