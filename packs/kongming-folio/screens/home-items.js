// 空明手札 · 主屏上的每一样东西怎么画：图标、小组件、装饰。返回 null 就是此刻没什么可看，平时不占地方。
import { shownName } from '../../../src/apps/kit.js';
import { feedUnread } from '../../../src/apps/feed-view.js';
import { weatherSourceLabel } from '../../../src/apps/weather-view.js';
import { btn, esc, go, icon, portrait } from '../parts.js';
import { SHORTCUTS } from '../home-pages.js';
import { dailyCard } from './daily.js';

const DAY = 86400000;
const face = (data, id) => { const c = data.getContact(id); return c ? portrait(c, '', data.getContactAvatar?.(id) ?? '') : ''; };

export const badge = (data, app) => {
    const label = app === 'plaza' ? data.plaza?.state().unread && '广场有新回复' : app === 'mail' ? data.mail?.unread() && '有信没拆' : app === 'diary' ? data.diary?.unread() && '日记还回来了' : feedUnread(data.feed, app) && '有新动态';
    return label ? `<i class="lv-feed-dot" aria-label="${label}"></i>` : '';
};
const link = (action, glyph, name) => btn(action, `<span>${glyph}</span><small>${esc(name)}</small>`, 'lv-app');

export function weatherBody(wx, tall) {
    if (wx.isParallel || !wx.hasAnyCity) return '';
    const col = (tag, city, rec) => `<div>${icon(rec?.current?.icon || 'weather', 20)}<span><b>${esc(rec?.city || city || tag)}</b><small>${esc(rec ? `${weatherSourceLabel[rec.source]} · ${rec.current.text}${rec.stale ? ' · 缓存' : ''}` : tag)}</small></span><b>${rec ? `${rec.current.temp}°` : '—'}</b></div>`;
    const ta = weatherSourceLabel[wx.contactSource] || 'TA';
    const inner = wx.sameCity || (!wx.contactCity && wx.userCity) ? col('我的城市', wx.userCity, wx.me)
        : wx.userCity && wx.contactCity ? col('我的城市', wx.userCity, wx.me) + col(ta, wx.contactCity, wx.ta)
            : col(wx.userCity ? '我的城市' : ta, wx.userCity || wx.contactCity, wx.me || wx.ta);
    return go('weather', `<span class="lv-weather"${tall ? ' data-tall' : ''}>${inner}</span>`, 'lv-cardlink');
}

/** 手机里的今天：人生里是现实日期，剧情里从正文日期认；认不出就空着。 */
export function calendarDay(dateText, now = Date.now()) {
    const full = /(\d{1,4})\s*[年/-]\s*(\d{1,2})\s*[月/-]\s*(\d{1,2})/.exec(dateText ?? '');
    if (full) return { y: +full[1], m: +full[2], d: +full[3] };
    const short = /(\d{1,2})\s*月\s*(\d{1,2})/.exec(dateText ?? '');
    return short ? { y: new Date(now).getFullYear(), m: +short[1], d: +short[2] } : null;
}
export function daysTo(date, today) {
    const parts = date.split('-').map(Number), base = Date.UTC(today.y, today.m - 1, today.d);
    if (parts.length === 3) return Math.round((Date.UTC(parts[0], parts[1] - 1, parts[2]) - base) / DAY);
    let at = Date.UTC(today.y, parts[0] - 1, parts[1]);
    if (at < base) at = Date.UTC(today.y + 1, parts[0] - 1, parts[1]);
    return Math.round((at - base) / DAY);
}
function calendar({ y, m, d }) {
    const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7, total = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `<div class="lv-hcal"><b>${m} 月</b><p>${[...'一二三四五六日'].map(w => `<i>${w}</i>`).join('')}${'<i></i>'.repeat(lead)}${Array.from({ length: total }, (_, i) => `<span${i + 1 === d ? ' aria-current="date"' : ''}>${i + 1}</span>`).join('')}</p></div>`;
}

const PAINT = {
    today({ data, today }) {
        const line = (row, i) => go(row.go, `${row.contactId ? face(data, row.contactId) : `<span class="lv-todayicon">${icon(row.icon || 'chat', 20)}</span>`}<span><b>${esc(row.title)}</b><small>${esc(row.note)}</small></span>${row.state ? `<em><i class="lv-dot"></i>${esc(row.state)}</em>` : icon('right', 14)}`, i ? 'lv-todayrow' : 'lv-todayrow lv-todaylead');
        return { html: `<section class="lv-today" aria-label="今天">${today.map(line).join('')}</section>`, h: today.length > 1 ? 2 : 1 };
    },
    now({ data, first, status }) {
        return first && { html: go(`chat/${first.id}`, `${face(data, first.id)}<span><b>${esc(shownName(first))}</b><small>${esc(first.doing || '去聊两句吧')}</small></span><em><i class="lv-dot"></i>${esc(status)}</em>`, 'lv-todayrow lv-todaylead', `和${shownName(first)}聊天`) };
    },
    read: env => dailyCard(env, 'read'),
    heart: env => dailyCard(env, 'heart'),
    weather({ wx }, item) { const html = weatherBody(wx, item.size === '2x2'); return html && { html }; },
    calendar({ day }) { return day && { html: calendar(day) }; },
    days({ day, anniversary }, item) {
        const own = item.date && day, n = own ? daysTo(item.date, day) : anniversary?.daysLeft;
        if (n == null) return null;
        const title = own ? item.text || '那一天' : anniversary.title;
        return { html: `<div class="lv-hdays"><small>${esc(title)}${n > 0 ? '还有' : n < 0 ? '已经' : ''}</small><strong>${n ? Math.abs(n) : '今天'}</strong>${n ? '<small>天</small>' : ''}</div>` };
    },
    note: (_, item) => ({ html: btn('fill:' + item.id, item.text ? `<p>${esc(item.text)}</p>` : '<p class="lv-hempty">点一下，写点什么</p>', 'lv-hnote', '便签') }),
    pick({ picked }, item) {
        const got = picked.get(item.id);
        if (!item.options.length) return { html: btn('fill:' + item.id, '<small>帮我选</small><b>先写几个选项</b>', 'lv-hpick') };
        return { html: btn('pick:' + item.id, `<small>${got ? '就这个' : `${item.options.length} 个里挑一个`}</small><b>${esc(got || '帮我选')}</b>`, 'lv-hpick') };
    },
    words: (_, item) => item.text && { html: `<p class="lv-hwords">${esc(item.text)}</p>`, bare: true },
    photo: (_, item) => item.src && { html: `<figure class="lv-hphoto"><img src="${esc(item.src)}" alt="${esc(item.text)}" draggable="false">${item.text ? `<figcaption>${esc(item.text)}</figcaption>` : ''}</figure>`, bare: true },
    sticker: (_, item) => item.src && { html: `<img class="lv-hsticker" src="${esc(item.src)}" alt="" draggable="false">`, bare: true },
    gap: () => ({ html: '', bare: true }),
    ext: ({ widgets }, item) => widgets.some(w => w.id === item.ref) && { html: `<div data-ext="${esc(item.ref)}"></div>` },
};

/** 一样东西 → { html, w, h, bare, link }；null = 现在不显示。 */
export function drawItem(env, item) {
    if (item.kind === 'app') {
        const app = env.apps.get(item.ref);
        return app ? { link: true, w: 1, h: 1, html: link('go:' + app.id, (app.icon || icon(app.iconName ?? app.id, 24)) + badge(env.data, app.id), app.name) } : null;
    }
    if (item.kind === 'act') {
        const cut = SHORTCUTS[item.ref];
        return cut && env.can(item.ref) ? { link: true, w: 1, h: 1, html: link('do:' + item.ref, icon(cut.icon, 24), cut.name) } : null;
    }
    const drawn = PAINT[item.kind]?.(env, item);
    if (!drawn) return null;
    const [w, h] = item.size.split('x').map(Number);
    return { w, h, ...drawn };
}

export const pageDots = (count, current) => (count < 2 ? '<nav class="lv-homedots"></nav>' : `<nav class="lv-homedots" aria-label="翻页">${Array.from({ length: count }, (_, i) => btn('page:' + i, '<i></i>', '', `第 ${i + 1} 页`).replace('<button ', `<button aria-current="${i === current}" `)).join('')}</nav>`);
