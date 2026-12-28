import { bondReason } from '../core/bond/state.js';
import { isCardHolder } from '../memory/card-kind.js';
import { labeled, promptLabel } from '../memory/prompts.js';
// 实时引擎·日程编排：每日首开 / 长离线时按联系人批生成日程与预写消息（压缩模式），并按今日日程更新「在做什么 / 在线状态」。
// 无副 API 或预算用尽时一次请求都不发（reserveBudget 把关）。
import { selectVisibleContext } from '../core/visibility.js';
import { resolveContactWorld } from '../core/contact-world.js';
import { renderTemplate, resolvePrompt } from '../memory/prompts.js';
import { resolveContactProfile } from '../memory/card-cleaner.js';
import { dossierFor } from '../memory/dossier-source.js';
import { choicesFor } from '../core/avatar/choices.js';
import { messageLine } from '../memory/message-format.js';
import { buildTask } from '../memory/request.js';
import { makeId } from '../storage/basics.js';
import { reserveBudget } from './budget.js';
import { HOUR_MS, parseClockOnDate, resolvePhoneClock } from './clocks.js';
import { VALID_PRESENCE, parseScheduleReply } from './schedule-parse.js';

const contactWorldInfo = resolveContactWorld; // 统一走 core/contact-world.js（含纯手机联系人）

const watermarkOf = (phone, cid) => String(phone.realtime?.watermarks?.[cid] ?? 0);
export { contactWorldInfo, watermarkOf };

/** 日程只要「人设为主 + 一小段世界观」，开局改过设定的再加 IF；没清洗过只有人设。 */
function schedulePersona(contact, settings, view) {
    const { world: whole, ifSetting } = dossierFor(view, contact);
    const world = whole.length > 200 ? `${whole.slice(0, 200)}…` : whole;
    return [resolveContactProfile(contact).persona, labeled(settings, 'world', world),
        ifSetting && renderTemplate(resolvePrompt('if_setting', settings).text, { content: ifSetting })].filter(Boolean).join('\n');
}

export function buildBatchRequest(contact, view, worldInfo, zone, settings, { compressed, offlineHours, story, wxSummary, now, featurePersona, faces = choicesFor(view, contact.id, now) }) {
    const vis = selectVisibleContext(view, { kind: 'dm', contactId: contact.id });
    const clockInfo = resolvePhoneClock({
        worldMode: worldInfo.worldMode,
        calendarAnchor: worldInfo.calendarAnchor,
        storyTime: story?.time ?? '',
        now,
        offsetMinutes: zone.offsetMinutes,
    });
    const name = contact.name;
    const tplId = compressed ? 'schedule_compressed' : 'schedule_batch';
    const recentMsgs = (vis.threads[contact.id]?.hotMessages ?? []).filter(m => !['pending', 'failed'].includes(m.deliveryState)).slice(-6)
        .map(m => m.capsule?.text ? promptLabel(settings, 'earlierPlot') + m.capsule.text : messageLine(m, name, view.user?.displayName || undefined)).join('\n');
    const agList = vis.agreements.filter(a => a.state === 'active').map(a => `- ${a.text}`).join('\n');
    const chrList = vis.chronicles.slice(-4).map(c => `- ${c.text}`).join('\n');
    const relation = vis.threads[contact.id]?.relationNow?.text;
    const vars = {
        charName: name,
        personaCard: featurePersona || schedulePersona(contact, settings, view),
        worldLabel: promptLabel(settings, worldInfo.worldMode === 'parallel' ? 'parallel' : 'coWorld'),
        dateText: worldInfo.worldMode === 'parallel' ? `${zone.period} ${zone.clock}` : `${clockInfo.displayDate} ${zone.clock}`,
        weekday: zone.weekday,
        offlineHours: String(Math.round(offlineHours)),
        festivalLine: clockInfo.festival ? `今天是${clockInfo.festival}\n` : '',
        weatherLine: wxSummary ? labeled(settings, 'weather', wxSummary) + '\n' : '',
        userStatusLine: view.user?.status ? labeled(settings, 'userStatus', view.user.status) + '\n' : '',
        relationNow: relation ? renderTemplate(resolvePrompt('relation_now', settings).text, { content: relation }) + '\n' : '',
        storyRecent: story?.plot ? labeled(settings, 'storyRecent', story.plot) + '\n' : '',
        agreements: agList ? labeled(settings, 'agreements', agList, '\n') + '\n' : '',
        chronicles: chrList ? labeled(settings, 'chronicles', chrList, '\n') + '\n' : '',
        lastChatLines: recentMsgs ? labeled(settings, 'transcript', recentMsgs, '\n') + '\n' : '',
    };
    return buildTask(settings, 'schedule', {
        avatar_rules: faces.render,
        source: () => renderTemplate(resolvePrompt(tplId, settings).user, vars),
        task: tpl => tpl(tplId, vars),
    }, { charName: name, userName: view.user?.displayName });
}

/** 步骤 1：为开启了作息且非见面中的联系人生成今日日程 + 预写消息。 */
export async function generateSchedules(d, run) {
    const { store, subApi, kernel, weather, getSettings, getState, logger } = d;
    const { now, settings, zone, view, curChatId, curStory, isLongOffline, offlineMs, summary } = run;
    const contacts = Object.values(view.contacts ?? {}).filter(c => c.withUser !== false && !isCardHolder(c, view.appData) && !bondReason(view.threads[c.id]?.bond));
    for (const c of contacts) {
        if (!run.current()) return;
        const phoneNow = store.getPhoneState();
        const wInfo = contactWorldInfo(c, view, curChatId, phoneNow);
        if (wInfo.worldMode === 'story_attached' || !wInfo.routineEnabled) continue;
        if (c.meetingSession?.active) continue;
        const existingDay = phoneNow.schedules?.[c.id]?.storyOrRealDate;
        if (!isLongOffline && existingDay === zone.dateStr) continue;

        const bud = await reserveBudget({ store, getSettings, subApi, kernel, dateStr: zone.dateStr });
        if (!bud.ok) continue;

        const wx = weather && wInfo.worldMode !== 'parallel'
            ? await weather.getDualWeather({ contact: c, world: wInfo, story: wInfo.inHome ? curStory : null, storyOnly: true })
            : { summary: '' };
        if (!run.current()) { await run.refund(); return; }
        const requestedWm = watermarkOf(store.getPhoneState(), c.id);
        const faces = choicesFor(getState(curChatId), c.id, now);
        const { messages } = buildBatchRequest(c, getState(curChatId), wInfo, zone, settings, {
            now, faces,
            featurePersona: d.featurePersona?.(c, run.lifeId),
            compressed: isLongOffline,
            offlineHours: offlineMs / HOUR_MS,
            story: wInfo.inHome ? curStory : null,
            wxSummary: wInfo.worldMode === 'parallel' ? '' : wx.summary,
        });
        let res;
        try {
            res = await subApi.request({ messages, purpose: 'live-bg', priority: 'background', manual: false });
        } catch (e) {
            if (e?.notSent) await run.refund();
            logger.warn?.('[蓝图Live] 日程生成失败', e);
            continue;
        }

        if (store.getChatKey() !== run.storyKey) return;
        const parsed = parseScheduleReply(res.text, { dateStr: zone.dateStr, offsetMinutes: zone.offsetMinutes, now, compressed: isLongOffline });
        await store.mutatePhone(p => {
            if (!p.contacts[c.id] || bondReason(p.threads[c.id]?.bond)) return;
            p.schedules ??= {};
            p.schedules[c.id] = {
                contactId: c.id,
                storyOrRealDate: zone.dateStr,
                slots: parsed.slots,
                ...(parsed.longAbsenceSummary ? { longAbsenceSummary: parsed.longAbsenceSummary } : {}),
                generatedAt: now,
            };
            p.plannedMessages ??= [];
            const currentWm = watermarkOf(p, c.id);
            for (const item of parsed.messages) {
                p.plannedMessages.push({
                    id: makeId('plan', now),
                    contactId: c.id,
                    scheduledAt: item.scheduledAt,
                    kind: item.kind,
                    draftLines: [item.text],
                    ...(item.choice && { facePick: faces.pick(c.id, item.choice) || null }),
                    contextWatermark: requestedWm,
                    status: currentWm === requestedWm ? 'pending' : 'needs_rewrite',
                });
            }
        });
        summary.generated++;
    }
}

/** 步骤 2：根据今日日程更新在场状态（doing / presence），非今日旧睡着状态在白天恢复在线。 */
export async function updatePresence(d, run) {
    const { store } = d;
    const { now, zone, view, curChatId } = run;
    await store.mutatePhone(p => {
        for (const [cid, contact] of Object.entries(p.contacts ?? {})) {
            const wInfo = contactWorldInfo(contact, view, curChatId, p);
            if (wInfo.worldMode === 'story_attached' || !wInfo.routineEnabled) continue;
            const liveContact = view.contacts[cid];
            if (liveContact?.meetingSession?.active) continue;
            const sched = p.schedules?.[cid];
            if (sched?.storyOrRealDate === zone.dateStr && sched.slots?.length) {
                const activeSlot = [...sched.slots].reverse().find(s => {
                    const at = parseClockOnDate(s.time, zone.dateStr, zone.offsetMinutes);
                    return at != null && at <= now;
                });
                if (activeSlot) {
                    contact.doing = activeSlot.summary;
                    if (VALID_PRESENCE.has(activeSlot.presenceHint)) contact.presence = activeSlot.presenceHint;
                }
            } else if (contact.presence === 'asleep' && zone.hour >= 7 && zone.hour < 22) {
                contact.presence = 'online';
            }
        }
    });
}
