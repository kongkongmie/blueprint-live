// 空明手札 · 锁屏：银杏铺满整屏，左上是日期和大时间；TA 此刻、未读通知。有密码的锁屏（privacy-lock.js）共用抬头。
import { STATUS_TEXT } from '../../../src/apps/chat-controller.js';
import { describeMessagePlain, nameBook, shownMessage, shownName } from '../../../src/apps/kit.js';
import { esc, go, icon } from '../parts.js';
import { faceOf } from './groups.js';
import { formatClockDisplay, wire } from './shared.js';

export function lockNotices(data, contacts) {
    return contacts.filter(c => data.getUnread(c.id)).map((c, i) => {
        const last = [...data.getMessages(c.id)].reverse().find(m => m.from !== 'me');
        return go(`chat/${c.id}`, `${faceOf(data, c)}<span><b>${esc(shownName(c))}</b><small>${c.kind === 'group' && last?.speaker ? esc(shownMessage(last, nameBook(data.getContacts())).speaker) + '：' : ''}${esc(describeMessagePlain(shownMessage(last, nameBook(data.getContacts()))))}</small></span><em>${data.getUnread(c.id)} 条未读 ${icon('right', 13)}</em>`, i ? 'lv-notice lv-subnotice' : 'lv-notice');
    }).join('');
}

/** 两种锁屏共用的抬头。时间和日期可以稍后再填。 */
export function lockHero(clock = '', date = '', state = '') {
    const [h, m] = (clock || ':').split(':');
    return `<div class="lv-lockhero"><div class="lv-lockbrand">空明手札<i></i>BLUEPRINT LIVE</div><div class="lv-lockdate">${esc(date)}</div><div class="lv-time">${esc(h)}<span>:</span>${esc(m)}</div>${state ? `<div class="lv-lockstate">${icon('lock', 15)}${state}</div>` : ''}</div>`;
}

export function lock(el, ctx) {
    const { data, ui } = ctx;
    const clockState = ui.clockState?.() ?? data.getClockState?.();
    const t = formatClockDisplay(clockState, ui.storyNow());
    const contacts = data.getContacts();
    const people = contacts.filter(c => c.kind !== 'group');
    const first = people.find(c => data.isContactInCurrentChat?.(c.id)) ?? people[0];
    const notices = lockNotices(data, contacts);
    // 今年的只写月日；别的年份（剧情里的日子）照原样。
    const day = String(t.date || '手札').replace(/^(\d{4})\s*年\s*(\d+)\s*月\s*(\d+)\s*日$/, (all, y, m, d) => (Number(y) === new Date().getFullYear() ? `${m}月${d}日` : all));
    const dateLine = [day, t.weekday, t.festival].filter(Boolean).join('　');
    const presenceLabel = first ? (STATUS_TEXT[first.presence] ?? '在线') : '';
    const anniv = clockState?.upcomingAnniversaries?.[0];
    el.innerHTML = `<div class="lv-lock lv-scroll">${lockHero(t.clock || '00:00', dateLine + (anniv ? `　${anniv.title}（${anniv.label}）` : ''))}`
        + `<div class="lv-notices">${notices}</div>`
        + (first ? `<div class="lv-nowline"><span class="lv-dot"></span><div><small>${esc(shownName(first))} · ${esc(presenceLabel)}</small><p>${esc(first.doing || '还没有写下此刻在做什么')}</p></div></div>` : '')
        + `${go('home', `打开主屏 ${icon('arrow', 18)}`, 'lv-unlock')}</div>`;
    wire(el, {});
}
