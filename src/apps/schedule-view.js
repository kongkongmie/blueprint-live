// TA 的日程视图模型（纯逻辑，无 DOM）：展示三只钟日期、每日时间轴、当前高亮时段、长离线摘要与后台预算。
import { shownName } from '../core/names.js';
import { resolveContactWorld } from '../core/contact-world.js';

export function buildScheduleView(data, contactId = null) {
    const world = data.getWorldState();
    const phone = data.getPhoneState?.() ?? {};
    const curChatId = data.getCurrentHomeChat?.() ?? null;
    const clockState = data.getClockState?.() ?? null;
    const contacts = data.getContacts().filter(c => c.kind !== 'group');
    const worldOf = c => (c
        ? resolveContactWorld(c, world, curChatId, phone)
        : { worldMode: world.worldMode, routineEnabled: !!world.routineEnabled, inHome: true, phoneOnly: false });

    const selected = contacts.find(c => c.id === contactId)
        ?? contacts.find(c => {
            const cw = worldOf(c);
            return cw.worldMode !== 'story_attached' && cw.routineEnabled;
        })
        ?? contacts[0]
        ?? null;

    const cWorld = worldOf(selected);
    const sched = selected ? (data.getSchedule?.(selected.id) ?? null) : null;
    const slots = Array.isArray(sched?.slots) ? sched.slots : [];
    const nowClock = clockState?.clock ?? '';

    let currentIdx = -1;
    if (nowClock && slots.length) {
        for (let i = 0; i < slots.length; i++) {
            if (String(slots[i].time ?? '') <= nowClock) currentIdx = i;
        }
    }
    const items = slots.map((slot, i) => ({
        time: String(slot.time ?? ''),
        summary: String(slot.summary ?? ''),
        presenceHint: String(slot.presenceHint || 'online'),
        state: currentIdx < 0 ? 'upcoming' : (i === currentIdx ? 'current' : (i < currentIdx ? 'past' : 'upcoming')),
    }));

    const planned = selected ? (data.getPlannedMessages?.(selected.id) ?? []) : [];
    const plannedCount = planned.filter(m => m.status === 'pending' || m.status === 'needs_rewrite').length;
    const transport = data.getTransportStatus();
    const budget = data.getBudgetStatus?.() ?? { date: '', used: 0, limit: 6, remaining: 6 };

    return {
        enabled: data.isEnabled(),
        contacts,
        selectedContact: selected,
        selectedName: selected ? shownName(selected) : '',
        worldMode: cWorld.worldMode,
        routineEnabled: cWorld.routineEnabled,
        phoneOnly: !!cWorld.phoneOnly,
        inCurrentChat: !!cWorld.inHome,
        clockState,
        schedule: sched,
        items,
        awaySummary: sched?.longAbsenceSummary ?? '',
        plannedCount,
        budget,
        backgroundAllowed: !!transport.backgroundAllowed,
    };
}
