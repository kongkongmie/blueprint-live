import { expireBonds, expiringBond } from '../core/bond/expiry.js';
import { bondReason, knownMessage } from '../core/bond/state.js';
// 实时引擎（tick(now)）：同世 / 平行陪伴下的每日日程批生成 + 到点揭晓 + 冲突合批改写 + 长离线压缩（≥48h）。
// 仅在总开关开、且存在开启现实作息的非剧情附属联系人时才挂心跳定时器；无副 API 严格 0 请求。
// 本文件只做「心跳编排 + tick 串行化」；日程解析在 schedule-parse.js，日程生成与在场状态在 schedule-plan.js，
// 冲突改写与揭晓在 schedule-reveal.js。
import { isCardHolder } from '../memory/card-kind.js';
import { readStoryContext } from '../memory/context-reader.js';
import { shouldSummarizeThread, summarizeThread } from '../memory/soft-summary.js';
import { refundBudget } from './budget.js';
import { HOUR_MS, resolveZoneParts } from './clocks.js';
import { contactWorldInfo, generateSchedules, updatePresence } from './schedule-plan.js';
import { revealDueMessages } from './schedule-reveal.js';

export { parseRewriteReply, parseScheduleReply } from './schedule-parse.js';

export const LONG_OFFLINE_MS = 48 * HOUR_MS;

/** 用户最近一次「在场」时间：上次心跳、上次看见、最近一条用户消息，取最晚者。刚开启作息时不会把昨天还在聊的人误判成长离线。 */
export function lastActiveAt(phone) {
    let last = Math.max(phone.realtime?.lastTickAt || 0, phone.realtime?.lastSeenAt || 0);
    for (const t of Object.values(phone.threads ?? {})) {
        for (const m of t.hotMessages ?? []) if (knownMessage(m) && m.from === 'me' && m.createdAt > last) last = m.createdAt;
    }
    return last;
}

export function createScheduler({ me, kernel, host, store, getState, subApi, clock, bus, weather, getSettings, offsetMinutes, logger = console, featurePersona, isGated = () => false } = {}) {
    let queue = Promise.resolve();
    let timerId = null;
    let offVis = null;

    function hasRoutineActive() {
        if (!kernel.isEnabled() || isGated()) return false; // 同层：现实作息与主动消息关闭
        const curChatId = store.getChatId();
        const view = getState(curChatId);
        if (view.worldMode !== 'story_attached' && view.routineEnabled) return true;
        const phone = store.getPhoneState();
        return Object.values(view.contacts ?? {}).filter(c => c.withUser !== false && !isCardHolder(c, view.appData)).some(c => {
            const info = contactWorldInfo(c, view, curChatId, phone);
            return info.worldMode !== 'story_attached' && info.routineEnabled;
        });
    }

    function clearHeartbeat() {
        if (timerId != null) { kernel.timers.clearTimeout(timerId); timerId = null; }
    }

    function scheduleNextHeartbeat() {
        clearHeartbeat();
        if (!kernel.isEnabled() || (!hasRoutineActive() && !Object.values(store.getPhoneState()?.threads ?? {}).some(t => expiringBond(t.bond)))) return;
        const ms = Math.max(10_000, Number(getSettings().realtime?.tickMs ?? 60_000));
        timerId = kernel.timers.setTimeout(() => {
            timerId = null;
            tick().catch(e => logger.warn?.('[蓝图Live] 心跳 tick 出错', e));
            scheduleNextHeartbeat();
        }, ms);
    }

    /** 用户发信 / 确认约定时调用：递进冲突水印，并把未揭晓的预写消息标成待改写。水印只因这两类用户动作递进。 */
    async function markConversationDirty(contactId) {
        if (!contactId) return;
        await store.mutatePhone(p => {
            p.realtime ??= { lastTickAt: 0, lastSeenAt: 0, pendingAbsence: null, watermarks: {} };
            p.realtime.watermarks ??= {};
            p.realtime.watermarks[contactId] = (p.realtime.watermarks[contactId] ?? 0) + 1;
            for (const pm of p.plannedMessages ?? []) {
                if (pm.contactId === contactId && pm.status === 'pending') pm.status = 'needs_rewrite';
            }
        });
    }

    const baseDeps = {
        kernel, host, clock, store, subApi, bus, weather, getSettings, getState, logger, featurePersona,
    };

    async function runTick(now, lifeId) {
        const summary = { revealed: [], generated: 0, rewritten: 0, voided: 0, summarized: 0, longOffline: false };
        if (!kernel.isEnabled() || store.getLifeId() !== lifeId) return summary;
        const scope = lifeId == null ? store : store.scoped(lifeId);
        const deps = { ...baseDeps, store: scope, getState: id => getState(id, lifeId) };
        if (!Number.isFinite(now)) throw new TypeError('无效时钟');

        await expireBonds(scope, now, bus);
        if (!kernel.isEnabled() || isGated() || store.getLifeId() !== lifeId) return summary;
        const settings = getSettings();
        const zone = resolveZoneParts(now, { offsetMinutes });
        const phone0 = scope.getPhoneState();
        const lastTickAt = phone0.realtime?.lastTickAt || 0;
        if (lastTickAt > 0 && now < lastTickAt) return { ...summary, skipped: 'clock_backwards' };

        const lastActive = lastActiveAt(phone0);
        const offlineMs = lastActive > 0 ? Math.max(0, now - lastActive) : 0;
        const isLongOffline = offlineMs >= LONG_OFFLINE_MS;
        summary.longOffline = isLongOffline;

        await scope.mutatePhone(p => {
            p.realtime ??= { lastTickAt: 0, lastSeenAt: 0, pendingAbsence: null, watermarks: {} };
            p.realtime.lastTickAt = now;
            if (isLongOffline) {
                for (const pm of p.plannedMessages ?? []) {
                    if (pm.status === 'pending' || pm.status === 'needs_rewrite') { pm.status = 'voided'; summary.voided++; }
                }
            }
        });

        const curChatId = store.getChatId();
        const view = getState(curChatId);
        if (lifeId !== store.getLifeId()) return summary;
        const curStory = lifeId == null && curChatId != null ? readStoryContext(host.getChat?.() ?? []) : null;
        // 固定作用域读到的永远是原人生；还能不能接着发请求，要看现在开着的是不是它。
        const storyKey = store.getChatKey();
        const current = () => kernel.isEnabled() && !isGated() && store.getLifeId() === lifeId && store.getChatKey() === storyKey;
        const refund = () => refundBudget({ store: store.scoped(lifeId), dateStr: zone.dateStr });
        const run = { lifeId, now, settings, zone, view, curChatId, storyKey, curStory, isLongOffline, offlineMs, summary, current, refund };

        await generateSchedules(deps, run);   // 1. 每日首开 / 长离线：批生成日程
        if (!current()) return summary;
        await updatePresence(deps, run);      // 2. 按今日日程更新在场状态
        if (!current()) return summary;
        await revealDueMessages(deps, run);   // 3. 冲突改写 + 揭晓

        if (lifeId === 'brain') {
            bus.emit('realtime:tick', summary);
            return summary; // 主脑有自己的记忆流程
        }

        // 4. 自动软小结检查（满足跨日 >=10 或 满40条，且预算允许）
        if (!current()) return summary;
        const latestView = getState(curChatId);
        const threshold = settings.rules?.softSummaryEvery ?? 40;
        for (const [tid, thread] of Object.entries(latestView.threads ?? {})) {
            if (!current()) return summary;
            if (!latestView.contacts[tid] || latestView.contacts[tid].withUser === false || bondReason(thread.bond)) continue;
            if (!shouldSummarizeThread(thread, { threshold, todayStr: zone.dateStr, offsetMinutes: zone.offsetMinutes })) continue;
            try {
                const sr = await summarizeThread({
                    threadId: tid, store: scope, getState: deps.getState, subApi, kernel, clock, getSettings, bus,
                    dateStr: zone.dateStr, offsetMinutes: zone.offsetMinutes, consumeBudget: true, current,
                });
                if (sr.summarized) summary.summarized++;
            } catch (e) {
                logger.warn?.('[蓝图Live] 自动软小结失败', e);
            }
        }

        bus.emit('realtime:tick', summary);
        return summary;
    }

    function tick(now = clock.now()) {
        const lifeId = store.getLifeId();
        const run = queue.then(() => runTick(now, lifeId));
        queue = run.catch(() => {});
        return run;
    }

    return {
        id: 'scheduler',
        tick,
        markConversationDirty,
        syncHeartbeat: scheduleNextHeartbeat,
        drain: () => queue,
        hasRoutineActive,
        activate() {
            scheduleNextHeartbeat();
            const doc = host.window?.document ?? globalThis.document;
            if (doc?.addEventListener) {
                const onVis = () => {
                    if (doc.visibilityState === 'visible' && hasRoutineActive()) tick().catch(() => {});
                };
                doc.addEventListener('visibilitychange', onVis);
                offVis = () => doc.removeEventListener('visibilitychange', onVis);
            }
        },
        deactivate() {
            clearHeartbeat();
            offVis?.();
            offVis = null;
        },
        dispose() {
            clearHeartbeat();
            offVis?.();
            offVis = null;
        },
    };
}
