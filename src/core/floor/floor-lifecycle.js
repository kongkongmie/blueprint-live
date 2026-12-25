import { FLOOR_KEY } from '../../storage/floor-replay.js';
import { isStoryRow } from './floor-state.js';

export function createFloorLifecycle(floor, position, drafts) {
    const { ctx, host, kernel, bus, session, state, changed, whenFree, release } = floor;
    const { latestStory, locate } = position;
    const { saveRetainedDrafts, draftChatKey, draftFloorOf, settleDrafts } = drafts;
    const off = [];

    function invalidate() {
        state.viewEpoch++;
        state.largePromptConfirmation = null;
        session.invalidate();
        state.pending?.abort();
        changed();
    }

    function onSwipe(floorIndex) {
        if (!ctx.isStoryChat()) return;
        const row = host.getChat()[floorIndex];
        // 酒馆新建候选时已备份旧候选，却仍沿用旧候选的 extra。
        if (row?.extra && Array.isArray(row.swipes) && row.swipe_id === row.swipes.length) {
            delete row.extra[FLOOR_KEY];
        }
        invalidate();
    }
    function onChat() {
        state.enteredChat = null;
        state.focus = null;
        state.gen = null;
        for (const item of state.deferred.splice(0)) item.resolve({ kept: true });
        invalidate();
        saveRetainedDrafts();
        state.chatSerial++;
        repairSoon();
    }
    /** 旧楼里写错位置的 phone 行：打开聊天、扩展就绪、正文生成结束后顺手修。 */
    function repairSoon() {
        const serial = state.chatSerial;
        const chatId = host.getChatId();
        const valid = () => serial === state.chatSerial && kernel.isEnabled() && ctx.isStoryChat() && !state.gen && !state.pending
            && host.getChatId() === chatId && !host.getHomeChatRef?.()?.isGroup;
        Promise.resolve().then(async () => {
            await whenFree();
            const { moved } = await session.repair(valid);
            if (!moved.length || host.getChatId() !== chatId) return;
            for (const index of moved) await host.redrawMessage?.(index);
            changed();
        }).catch(error => ctx.logger?.warn?.('[蓝图Live] 旧楼手机行修复失败', error));
    }
    function onGenerationStart(type, _params, dryRun) {
        if (dryRun || type === 'quiet' || type === 'impersonate' || !kernel.isEnabled()) return;
        if (state.gen) onGenerationEnd();
        state.largePromptConfirmation = null;
        const rows = host.getChat() ?? [];
        const index = latestStory(rows);
        const row = rows[index];
        const swipeId = row?.swipe_id;
        // 酒馆向右新建候选时，生成开始前已把 swipe_id 切到尚不存在的候选。
        const originalSwipe = type === 'swipe' && Array.isArray(row?.swipes) && swipeId === row.swipes.length ? swipeId - 1 : swipeId;
        state.gen = { chatKey: draftChatKey(host.getChatId()), baseIndex: index, swipeId, row, mes: row?.mes,
            floor: draftFloorOf(index, row, originalSwipe), drafts: new Map() };
        changed();
    }
    function onGenerationEnd(stopped = false) {
        const start = state.gen;
        if (!start) return;
        state.gen = null;
        const rows = host.getChat() ?? [];
        const index = latestStory(rows);
        const row = rows[index];
        const settled = !stopped && start.chatKey === draftChatKey(host.getChatId()) && isStoryRow(row)
            && (index !== start.baseIndex || row !== start.row || row.swipe_id !== start.swipeId || row.mes !== start.mes);
        const waiting = state.deferred.splice(0);
        const loc = settled && locate();
        if (loc && (waiting.length || start.drafts.size)) {
            state.draftFlush = settleDrafts(loc, index, [...start.drafts.values()], waiting);
        } else { // 生成失败或被停止：草稿留在原层
            for (const item of waiting) item.resolve({ kept: true });
            saveRetainedDrafts();
        }
        changed();
        Promise.resolve(state.draftFlush).then(repairSoon);
    }
    function stop() {
        state.enteredChat = null;
        state.chatSerial++;
        for (const unsubscribe of off.splice(0)) unsubscribe();
        for (const item of state.deferred.splice(0)) item.resolve({ kept: true });
        state.gen = null;
        state.focus = null;
        invalidate();
        release();
    }
    const module = {
        id: 'floor-phone',
        activate() {
            const t = host.eventTypes ?? {};
            for (const name of ['CHAT_CHANGED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_EDITED', 'MESSAGE_SENT', 'MESSAGE_RECEIVED']) {
                const type = t[name];
                // 酒馆在开始生成后才通知用户楼已发出。收到正文楼以外的旧式通知时补一次收尾。
                const handler = name === 'MESSAGE_SWIPED' ? onSwipe : name === 'CHAT_CHANGED' ? onChat
                    : name === 'MESSAGE_SENT' ? index => {
                        if (!host.getChat()?.[index]?.is_user) onGenerationEnd();
                        invalidate();
                    } : invalidate;
                if (type) off.push(host.on(type, handler));
            }
            if (t.GENERATION_ENDED) off.push(host.on(t.GENERATION_ENDED, () => onGenerationEnd()));
            if (t.GENERATION_STOPPED) off.push(host.on(t.GENERATION_STOPPED, () => onGenerationEnd(true)));
            saveRetainedDrafts();
            repairSoon();
            off.push(bus.on('message:typing', p => { if (!p.typing) release(); }));
        },
        deactivate: stop,
        dispose: stop,
    };

    return { module, onGenerationStart };
}
