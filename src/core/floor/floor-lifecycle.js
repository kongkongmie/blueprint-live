import { FLOOR_KEY } from '../../storage/floor-replay.js';
import { isStoryRow } from './floor-state.js';

const IDLE_MS = 10000;
const PREPARE_MS = 30000; // 过了斜杠命令、API 也连着，就是真要写了：多等插件准备一会儿

export function createFloorLifecycle(floor, position, drafts, announceStoryRequests) {
    const { ctx, host, kernel, bus, session, state, changed, release } = floor;
    const { latestStory, locate, settleFocus } = position;
    const { saveRetainedDrafts, draftChatKey, draftFloorOf, settleDrafts } = drafts;
    const off = [];
    let completion = null;
    let watch;
    const landed = (start, index, row) => start.chatKey === draftChatKey(host.getChatId()) && isStoryRow(row)
        && (index !== start.baseIndex || row !== start.row || row.swipe_id !== start.swipeId || row.mes !== start.mes);

    function invalidate() {
        const ending = completion;
        completion = null;
        state.viewEpoch++;
        state.largePromptConfirmation = null;
        session.invalidate();
        state.pending?.abort();
        if (ending && state.gen === ending.generation) onGenerationEnd(true);
        settleFocus?.();
        changed();
    }

    function matchesCompletion(index) {
        const rows = host.getChat() ?? [];
        return completion && index === completion.index && latestStory(rows) === index
            && rows[index] === completion.row && rows[index].swipe_id === completion.swipeId
            && draftChatKey(host.getChatId()) === completion.generation.chatKey;
    }

    function onReceived(index) {
        if (!matchesCompletion(index) || completion.received) return invalidate();
        completion.received = true;
        // 流式正文在 RECEIVED 的监听器全部完成后才发 RENDERED。
        completion.awaitRender = state.gen === completion.generation && !!host.eventTypes.CHARACTER_MESSAGE_RENDERED;
        changed();
    }

    function onRendered(index) {
        if (completion?.awaitRender && index === completion.index) {
            onGenerationEnd(!matchesCompletion(index));
        }
    }

    function onSwipe(floorIndex) {
        if (!ctx.isStoryChat()) return;
        const row = host.getChat()[floorIndex];
        // 酒馆新建候选时已备份旧候选，却仍沿用旧候选的 extra。
        if (row?.extra && Array.isArray(row.swipes) && row.swipe_id === row.swipes.length) {
            delete row.extra[FLOOR_KEY];
        }
        invalidate();
        announceStoryRequests(floorIndex);
    }
    function onChat() {
        clearTimeout(watch);
        state.enteredChat = null;
        state.focus = null;
        state.gen = null;
        for (const item of state.deferred.splice(0)) item.resolve({ kept: true });
        invalidate();
        saveRetainedDrafts();
    }
    function onGenerationStart(type, _params, dryRun) {
        if (dryRun || type === 'quiet' || type === 'impersonate' || !kernel.isEnabled()) return;
        if (completion) invalidate();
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
        watchIdle(state.gen);
        changed();
    }
    // 斜杠命令、没连 API 时，酒馆报了「开始生成」就直接退出，不报结束。隔几秒看一眼，确实没在写就收尾。
    function watchIdle(generation, wait = IDLE_MS) {
        clearTimeout(watch);
        if (!host.storyGenerating) return;
        watch = setTimeout(() => {
            if (state.gen !== generation) return;
            if (completion || host.storyGenerating()) watchIdle(generation);
            else onGenerationEnd();
        }, wait);
        watch.unref?.();
    }
    // 走到这里说明不是斜杠命令。前面有插件拖太久、已经当没在写收了尾的，重新记上。
    function onCommandsDone(type, _params, dryRun) {
        if (dryRun || !host.storyGenerating || !ctx.isStoryChat() || type === 'quiet' || type === 'impersonate' || !kernel.isEnabled()) return;
        if (!state.gen) onGenerationStart(type);
        if (host.apiConnected()) watchIdle(state.gen, PREPARE_MS);
    }
    function onGenerationEnd(stopped = false) {
        const start = state.gen;
        if (!start) return;
        clearTimeout(watch);
        state.gen = null;
        const ending = completion;
        const rows = host.getChat() ?? [];
        const index = latestStory(rows);
        const row = rows[index];
        const settled = !stopped && landed(start, index, row) && (!ending || matchesCompletion(index));
        const waiting = state.deferred.splice(0);
        const loc = settled && locate();
        if (loc && (waiting.length || start.drafts.size)) {
            state.draftFlush = settleDrafts(loc, index, [...start.drafts.values()], waiting);
            if (ending) {
                const clear = () => { if (completion === ending) completion = null; };
                void state.draftFlush.then(clear, clear);
            }
        } else { // 生成失败或被停止：草稿留在原层
            completion = null;
            for (const item of waiting) item.resolve({ kept: true });
            // 重新生成被停下时旧楼已经没了，草稿挪到现在的最新楼，否则再也看不到。
            const here = start.drafts.size && start.row && !rows.includes(start.row) && start.chatKey === draftChatKey(host.getChatId()) && locate();
            if (here) state.draftFlush = settleDrafts(here, here.latest, [...start.drafts.values()], []);
            else saveRetainedDrafts();
        }
        settleFocus?.();
        changed();
    }
    function stop() {
        clearTimeout(watch);
        state.enteredChat = null;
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
            for (const name of ['CHAT_CHANGED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_EDITED', 'MESSAGE_SENT']) {
                const type = t[name];
                // 酒馆在开始生成后才通知用户楼已发出。收到正文楼以外的旧式通知时补一次收尾。
                const handler = name === 'MESSAGE_SWIPED' ? onSwipe : name === 'CHAT_CHANGED' ? onChat
                    : name === 'MESSAGE_SENT' ? index => {
                        if (!host.getChat()?.[index]?.is_user) onGenerationEnd();
                        invalidate();
                    } : invalidate;
                if (type) off.push(host.on(type, handler));
            }
            if (t.GENERATION_AFTER_COMMANDS) off.push(host.on(t.GENERATION_AFTER_COMMANDS, onCommandsDone, { first: true }));
            if (t.MESSAGE_RECEIVED) off.push(host.on(t.MESSAGE_RECEIVED, onReceived, { first: true }));
            if (t.MESSAGE_RECEIVED) off.push(host.on(t.MESSAGE_RECEIVED, announceStoryRequests));
            if (t.CHARACTER_MESSAGE_RENDERED) off.push(host.on(t.CHARACTER_MESSAGE_RENDERED, index => {
                onRendered(index);
                announceStoryRequests(index);
            }));
            if (t.GENERATION_ENDED) off.push(host.on(t.GENERATION_ENDED, () => {
                const generation = state.gen;
                if (!generation) return;
                if (!completion && (state.deferred.length || generation.drafts.size)) {
                    const rows = host.getChat() ?? [];
                    const index = latestStory(rows), row = rows[index];
                    if (landed(generation, index, row)) {
                        completion = { generation, index, row, swipeId: row.swipe_id, received: false, awaitRender: false };
                    }
                }
                // 首位监听器在 emit 的第一次 await 前运行：先抓住本轮，
                // 再让同一调用栈发出的 STOPPED 抢先保留草稿。
                queueMicrotask(() => {
                    if (state.gen === generation && !completion?.awaitRender) onGenerationEnd();
                });
            }, { first: true }));
            if (t.GENERATION_STOPPED) off.push(host.on(t.GENERATION_STOPPED, () => onGenerationEnd(true), { first: true }));
            saveRetainedDrafts();
            off.push(bus.on('message:typing', p => { if (!p.typing) release(); }));
        },
        deactivate: stop,
        dispose: stop,
    };

    return { module, onGenerationStart };
}
