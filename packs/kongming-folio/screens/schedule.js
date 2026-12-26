// 空明手札 · TA 的日程（转正 App）：三只钟日期、联系人切换、时间轴高亮此刻、长离线摘要、预算剩余与手动同步。
import { shownName } from '../../../src/apps/kit.js';
import { buildScheduleView } from '../../../src/apps/schedule-view.js';
import { btn, empty, esc, go, heading } from '../parts.js';
import { formatClockDisplay, intro, offNote, showError, wire, withBusy } from './shared.js';

const STATE_LABEL = { current: '此刻', past: '已过', upcoming: '待发生' };

export function schedule(el, ctx) {
    const { data, ui } = ctx;
    const brain = data.context?.get()?.lifeId === 'brain';
    let selectedId = null;
    let busy = false;
    let alive = true;
    ui.onLeave(() => { alive = false; });

    const paint = () => {
        const v = buildScheduleView(data, selectedId);
        if (v.selectedContact) selectedId = v.selectedContact.id;
        const t = formatClockDisplay(v.clockState, ui.storyNow());
        const eyebrow = [t.date || '今日手札', t.weekday].filter(Boolean).join(' · ');

        const tabs = !brain && v.contacts.length
            ? `<div class="lv-options">${v.contacts.map(c => btn(`pick:${c.id}`, esc(shownName(c)), `lv-choice ${c.id === v.selectedContact?.id ? 'lv-selected' : ''}`)).join('')}</div>`
            : '';

        if (!v.selectedContact) {
            el.innerHTML = `${heading({ back: brain ? 'chat/brain' : undefined, title: brain ? '主脑的日程' : 'TA 的日程', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll">${intro(eyebrow, 'TA 的日程')}${offNote(ctx)}${empty({ iconName: 'books', title: '还没有联系人', desc: data.capabilities?.floor === false ? '先去通讯录添加朋友。' : '先去通讯录加一位正文里认识的朋友。', actionHTML: go('contacts', '打开通讯录', 'lv-paperbtn') })}</div>`;
            wire(el, {});
            return;
        }

        const offReason = brain ? '开启后，主脑会按现实时间安排日程，也会主动发消息。' : v.worldMode === 'story_attached'
            ? '现在跟着剧情走，用正文里的时间，TA 没有单独的日程。'
            : (v.phoneOnly
                ? '还没让 TA 主动找你。打开后 TA 会有自己的一天，也会来找你。'
                : '还没让 TA 主动找你。打开后 TA 会有自己的一天，也会来找你。');
        const routineGuide = v.worldMode === 'story_attached' || !v.routineEnabled
            ? `<div class="lv-margin lv-routine-guide">${esc(offReason)}<div class="lv-options">${v.phoneOnly ? btn('enable-phone-routine', brain ? '开启现实日程' : '让 TA 主动来找我', 'lv-paperbtn') : `${go('settings', '去设置打开', 'lv-paperbtn')}${go('wizard', '开机向导', 'lv-link')}`}</div></div>`
            : '';

        const budgetText = !v.backgroundAllowed
            ? '还没接好模型，暂时排不了日程'
            : `今天的额度用了 ${v.budget.used} 次，最多 ${v.budget.limit} 次`;

        const syncBar = v.worldMode !== 'story_attached' && v.routineEnabled
            ? `<div class="lv-budget-row"><small>${esc(budgetText)}${v.plannedCount ? ` · 待揭晓 ${v.plannedCount} 条` : ''}</small>${btn('sync-tick', busy ? '同步中…' : '立即同步日程', 'lv-paperbtn')}</div>`
            : '';

        const away = v.awaySummary ? `<aside class="lv-margin"><strong>近几天动态</strong><p>${esc(v.awaySummary)}</p></aside>` : '';

        const timeline = v.items.length
            ? `<ol class="lv-timeline">${v.items.map(it => `<li class="${it.state === 'current' ? 'lv-current' : ''}"><time>${esc(it.time)}</time><div><b>${esc(it.summary)}</b><small>${esc(STATE_LABEL[it.state] ?? '')}</small></div></li>`).join('')}</ol>`
            : brain && routineGuide ? '' : empty({ iconName: 'books', title: '今天还没有日程', desc: v.selectedContact.doing || ('让 TA 主动找你之后，点「立即同步日程」就会排好今天。') });

        const scopeNote = v.phoneOnly
            ? (brain ? '按设备的现实时间排日程' : '纯手机好友（按 TA 自己的时间与作息走）')
            : (v.inCurrentChat ? '' : 'TA 来自另一段故事，作息按那边的设定走');

        el.innerHTML = `${heading({ back: brain ? 'chat/brain' : undefined, title: brain ? '主脑的日程' : 'TA 的日程', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll">${brain ? '<p class="lv-note">' + esc(eyebrow) + '</p>' : intro(eyebrow, 'TA 的日程', scopeNote)}${offNote(ctx)}${tabs}${routineGuide}${syncBar}${away}${timeline}</div>`;

        wire(el, {
            pick: id => { selectedId = id; paint(); },
            'enable-phone-routine': async () => {
                try {
                    await data.updateContactWorld(v.selectedContact.id, { routineEnabled: true });
                    ui.toast(brain ? '已开启主脑的日程' : `${v.selectedName} 以后会主动来找你`);
                    paint();
                } catch (e) { showError(ctx, e); }
            },
            'sync-tick': async () => {
                if (busy) return;
                if (!ctx.isEnabled()) { ui.toast('请先在设置中开启蓝图 Live'); return; }
                busy = true;
                paint();
                try {
                    const res = await withBusy(ctx, '正在同步日程…', () => data.tick());
                    if (!alive) return;
                    busy = false;
                    const msg = res.generated
                        ? `已更新日程 · 新揭晓 ${res.revealed.length} 条消息`
                        : (res.revealed.length ? `已揭晓 ${res.revealed.length} 条消息` : '日程已同步');
                    ui.toast(msg);
                    paint();
                } catch (e) {
                    if (!alive) return;
                    busy = false;
                    showError(ctx, e);
                    paint();
                }
            },
        });
    };

    paint();
    ui.onRefresh(() => paint());
}
