// 空明手札 · 锁屏：三只钟时间与日期、银杏/站台印版、TA 此刻行、未读通知叠卡。
import { STATUS_TEXT } from '../../../src/apps/chat-controller.js';
import { describeMessagePlain } from '../../../src/apps/kit.js';
import { esc, go, icon, label, picture } from '../parts.js';
import { faceOf } from './groups.js';
import { formatClockDisplay, wire } from './shared.js';

export function lockNotices(data, contacts) {
    return contacts.filter(c => data.getUnread(c.id)).map((c, i) => {
        const last = [...data.getMessages(c.id)].reverse().find(m => m.from !== 'me');
        return go(`chat/${c.id}`, `${faceOf(data, c)}<span><b>${esc(c.remark || c.name)}</b><small>${c.kind === 'group' && last?.speaker ? esc(last.speaker) + '：' : ''}${esc(describeMessagePlain(last))}</small></span><em>${data.getUnread(c.id)} 条未读 ${icon('right', 13)}</em>`, i ? 'lv-notice lv-subnotice' : 'lv-notice');
    }).join('');
}

export function lock(el, ctx) {
    const { data, ui } = ctx;
    const prefs = ctx.theme.prefs;
    const clockState = ui.clockState?.() ?? data.getClockState?.();
    const t = formatClockDisplay(clockState, ui.storyNow());
    const contacts = data.getContacts();
    const people = contacts.filter(c => c.kind !== 'group');
    const first = people.find(c => data.isContactInCurrentChat?.(c.id)) ?? people[0];
    const notices = lockNotices(data, contacts);
    const [hh, mm] = (t.clock || '00:00').split(':');
    const dateLine = [t.date || '手札', t.weekday, t.festival].filter(Boolean).join(' · ');
    const presenceLabel = first ? (STATUS_TEXT[first.presence] ?? '在线') : '';
    const anniv = clockState?.upcomingAnniversaries?.[0];
    el.innerHTML = `<div class="lv-lock lv-scroll"><div class="lv-lockhead">${label('空明手札　 /　 蓝图 LIVE')}${icon('lock', 17)}</div><div class="lv-time">${esc(hh)}<span>:</span>${esc(mm)}</div><div class="lv-lockdate">${esc(dateLine)}${anniv ? ` · ${esc(anniv.title)}（${esc(anniv.label)}）` : ''}</div>`
        + `<div class="lv-lockprint"><div class="lv-print">${picture(prefs.wall)}</div>${prefs.wall === 'leaf' ? '<div class="lv-printcap"><b>银杏</b><span>Ginkgo biloba</span></div>' : ''}</div>`
        + (first ? `<div class="lv-nowline"><span class="lv-dot"></span><div>${label(`TA 此刻 · ${esc(first.remark || first.name)} · ${esc(presenceLabel)}`)}<p>${esc(first.doing || '还没有写下此刻在做什么')}</p></div></div>` : '')
        + `<div class="lv-notices">${notices || '<p class="lv-quiet">暂无未读消息。</p>'}</div>${go('home', `打开主屏 ${icon('arrow', 16)}`, 'lv-unlock')}</div>`;
    wire(el, {});
}
