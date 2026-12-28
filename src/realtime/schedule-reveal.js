import { bondReason } from '../core/bond/state.js';
import { labeled } from '../memory/prompts.js';
// 实时引擎·冲突与揭晓：到点的预写消息若与最新聊天冲突（水印变了），按联系人合批请求一次改写，改不了就作废；通过后揭晓进未读。
// 水印只因「用户发信 / 确认约定」递进（markConversationDirty），后台生成不会自我作废。
import { selectVisibleContext } from '../core/visibility.js';
import { renderTemplate, resolvePrompt } from '../memory/prompts.js';
import { choicesFor, resolveChoice, chosenFace } from '../core/avatar/choices.js';
import { messageLine } from '../memory/message-format.js';
import { plannedPayload } from '../memory/line-protocol.js';
import { translated } from '../memory/translation.js';
import { buildTask } from '../memory/request.js';
import { clockText } from '../memory/relative-time.js';
import { makeId } from '../storage/basics.js';
import { reserveBudget } from './budget.js';
import { contactWorldInfo, watermarkOf } from './schedule-plan.js';
import { parseRewriteReply } from './schedule-parse.js';

/** 步骤 3：扫描到点消息 → 冲突项合批改写 → 揭晓。 */
export async function revealDueMessages(d, run) {
    const { store, subApi, kernel, bus, getSettings, getState, logger } = d;
    const { now, settings, zone, curChatId, summary } = run;
    let view = getState(curChatId);
    const phonePreReveal = store.getPhoneState();
    const dueItems = (phonePreReveal.plannedMessages ?? [])
        .filter(pm => {
            if (pm.scheduledAt > now) return false;
            if (pm.status !== 'pending' && pm.status !== 'needs_rewrite') return false;
            if (bondReason(phonePreReveal.threads[pm.contactId]?.bond)) return false;
            const c = view.contacts[pm.contactId];
            if (!c || c.meetingSession?.active) return false;
            const wInfo = contactWorldInfo(c, view, curChatId, phonePreReveal);
            return wInfo.worldMode !== 'story_attached' && wInfo.routineEnabled;
        })
        .sort((a, b) => a.scheduledAt - b.scheduledAt);

    const dueIds = dueItems.map(pm => pm.id);
    const conflictByContact = new Map();
    const readyIds = new Set();

    for (const pm of dueItems) {
        const dirty = pm.status === 'needs_rewrite' || pm.contextWatermark !== watermarkOf(phonePreReveal, pm.contactId);
        if (dirty) {
            if (!conflictByContact.has(pm.contactId)) conflictByContact.set(pm.contactId, []);
            conflictByContact.get(pm.contactId).push(pm);
        } else {
            readyIds.add(pm.id);
        }
    }

    const picks = new Map(), faces = new Map();
    const rewrittenTexts = new Map();
    const voidIds = new Set();
    const deferred = new Set(); // 切走或关机后不再发改写请求，这些留着下次再看

    for (const [cid, list] of conflictByContact.entries()) {
        const c = view.contacts[cid];
        const later = () => { for (const pm of list) deferred.add(pm.id); };
        if (!run.current()) { later(); continue; }
        const bud = await reserveBudget({ store, getSettings, subApi, kernel, dateStr: zone.dateStr });
        if (!bud.ok) {
            for (const pm of list) voidIds.add(pm.id);
            continue;
        }
        if (!run.current()) { await run.refund(); later(); continue; }
        const vis = selectVisibleContext(getState(curChatId), { kind: 'dm', contactId: cid });
        const name = c.name;
        const requestedWm = watermarkOf(store.getPhoneState(), cid);
        const recentChat = (vis.threads[cid]?.hotMessages ?? []).filter(m => !['pending', 'failed'].includes(m.deliveryState)).slice(-6)
            .map(m => messageLine(m, name, view.user?.displayName || undefined)).join('\n');
        const agList = vis.agreements.filter(a => a.state === 'active').map(a => `- ${a.text}`).join('\n');
        const pendingList = list.map((pm, i) => `${i + 1}. ${pm.draftLines.join(' ')}`).join('\n');
        const vars = {
            charName: name,
            nowText: `${zone.dateStr} ${zone.clock}`,
            recentChat: [d.featurePersona?.(c, run.lifeId), recentChat].filter(Boolean).join('\n') || '（无）',
            agreements: agList ? labeled(settings, 'agreements', agList, '\n') + '\n' : '',
            pendingList,
        };
        try {
            const choices = choicesFor(view, cid, now);
            const { messages } = buildRewriteRequest(settings, vars, view.user?.displayName, choices);
            const res = await subApi.request({
                messages,
                purpose: 'live-bg', priority: 'background', manual: false,
            });
            if (!run.current()) { later(); continue; }
            if (watermarkOf(store.getPhoneState(), cid) !== requestedWm) {
                for (const pm of list) voidIds.add(pm.id);
                continue;
            }
            // 有答复时，没提到的按原样发；整份读不出来才全部作废
            const actions = parseRewriteReply(res.text, list.map((_, i) => String(i + 1)));
            for (const [i, pm] of list.entries()) {
                const act = actions.get(String(i + 1));
                if (act?.choice || act?.op === 'rewrite') picks.set(pm.id, choices.pick(cid, act.choice));
                if (act?.op === 'rewrite' && act.text) {
                    rewrittenTexts.set(pm.id, act.text);
                    readyIds.add(pm.id);
                    summary.rewritten++;
                } else if (actions.size && act?.op !== 'void') {
                    readyIds.add(pm.id);
                } else {
                    voidIds.add(pm.id);
                }
            }
        } catch (e) {
            if (e?.notSent) await run.refund();
            if (!run.current()) { later(); continue; }
            logger.warn?.('[蓝图Live] 预写改写失败', e);
            for (const pm of list) voidIds.add(pm.id);
        }
    }

    if (!run.current()) return;
    for (const pm of dueItems) {
        const pick = picks.has(pm.id) ? picks.get(pm.id) : pm.facePick;
        if (!pick || !readyIds.has(pm.id) || !run.current()) continue;
        const face = await resolveChoice({ ...d, clock: { now: () => now } }, view, pm.contactId, pick, view.threads[pm.contactId]?.hotMessages);
        if (face) faces.set(pm.id, { pick, face });
    }
    const addedEvents = [];
    if (dueIds.length) {
        await store.mutatePhone(p => {
            for (const pm of p.plannedMessages ?? []) {
                if (!dueIds.includes(pm.id) || deferred.has(pm.id)) continue;
                if (pm.status !== 'pending' && pm.status !== 'needs_rewrite') continue;
                // 出门在外时，按平常日子预写的消息对不上
                if (voidIds.has(pm.id) || !readyIds.has(pm.id) || p.mail?.trips?.[pm.contactId] || bondReason(p.threads[pm.contactId]?.bond)) {
                    pm.status = 'voided';
                    summary.voided++;
                    continue;
                }
                const lines = rewrittenTexts.has(pm.id) ? [rewrittenTexts.get(pm.id)] : pm.draftLines;
                const t = p.threads[pm.contactId];
                if (!t) { pm.status = 'voided'; continue; }
                for (const line of lines) {
                    if (!String(line ?? '').trim()) continue;
                    const msg = {
                        id: makeId('msg', pm.scheduledAt),
                        from: pm.contactId,
                        ...(p.contacts[pm.contactId]?.bilingual ? translated : same => same)(plannedPayload(line)),
                        createdAt: pm.scheduledAt,
                        displayTime: clockText(pm.scheduledAt, zone.offsetMinutes),
                        deliveryState: 'sent',
                        visibility: 'private',
                        markedForStory: false,
                        origin: 'live',
                    };
                    t.hotMessages.push(msg);
                    t.unreadCount = (t.unreadCount ?? 0) + 1;
                    addedEvents.push({ threadId: pm.contactId, msgId: msg.id, message: msg });
                    summary.revealed.push({ ...msg, plannedId: pm.id });
                }
                const change = faces.get(pm.id);
                if (change && kernel.isEnabled() && chosenFace(p, pm.contactId, change.pick, now, t.hotMessages, change.face.avatar)) {
                    const msg = { ...change.face, id: makeId('msg', now), from: pm.contactId, createdAt: now,
                        displayTime: clockText(now, zone.offsetMinutes), deliveryState: 'sent', visibility: 'private', origin: 'live' };
                    t.hotMessages.push(msg);
                    addedEvents.push({ threadId: pm.contactId, msgId: msg.id, message: msg });
                }
                pm.status = 'revealed';
            }
        });
    }
    for (const ev of addedEvents) bus.emit('message:added', { threadId: ev.threadId, msgId: ev.msgId });
}

export function buildRewriteRequest(settings, vars, userName, faces) {
    return buildTask(settings, 'schedule', {
        avatar_rules: faces?.render ?? (() => false),
        source: () => renderTemplate(resolvePrompt('schedule_rewrite', settings).user, vars),
        task: tpl => tpl('schedule_rewrite', vars),
    }, { charName: vars.charName, userName });
}
