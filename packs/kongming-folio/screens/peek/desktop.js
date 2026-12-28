// TA 的手机 · 桌面：壁纸、手机怎么到你手上、停在哪、通知和一排 App。
import { fakePhoto } from '../../fake-photo.js';
import { btn, esc, icon } from '../../parts.js';

const ICONS = { messages: 'chat', album: 'layers', notes: 'pen', browser: 'search', weibo: 'weibo' };
const FORM_ICONS = { list: 'archive', notes: 'book', photos: 'camera', timeline: 'schedule' };
export const appIcon = app => /账|消费|钱包/.test(app?.name) ? 'wallet' : ICONS[app?.key] ?? FORM_ICONS[app?.form] ?? 'bell';

/** 壁纸没洗出来时，用描述算出来的失焦颜色铺满；洗过的用真图。 */
export function wallpaper(desc, draw) {
    const src = desc && draw?.available ? draw.of(desc).src : '';
    return `<div class="lv-peek-wall" aria-hidden="true">${src ? `<img alt="" src="${esc(src)}">` : fakePhoto({ desc: desc || '夜里的窗' }).replace(/<figcaption>[\s\S]*<\/figcaption>/, '')}</div>`;
}

// 只用联系人编号决定布局，翻新记录不会重新洗牌。
export function deviceStyle(id) {
    let seed = 0;
    for (const ch of id) seed = (seed * 31 + ch.codePointAt(0)) >>> 0;
    return { seed, style: '--lv-peek-hue:' + (seed % 120 - 60) + 'deg;--lv-peek-radius:' + (14 + seed % 13) + 'px' };
}

export function status(clock, name, readOnly) {
    return `<div class="lv-peek-status"><b>${esc(clock.clock)}</b><p class="lv-peek-tag">${icon('eye', 14)}<span>正在看</span><em>${esc(name)}</em><span>的手机${readOnly ? ' · 只读' : ''}</span></p>${icon('signal', 16)}${icon('battery', 20)}</div>`;
}

function notifications(phone) {
    if (!phone) return [];
    const chats = phone.pages.messages;
    const notices = phone.notices.filter(n => !phone.seen.includes(n.key) && (n.key !== 'messages' || chats?.visit !== phone.visits));
    if (chats?.visit !== phone.visits) return notices;
    return [...chats.rows.filter(r => r.unread).map(r => ({
        key: 'messages', from: r.name, text: r.lines.at(-1).text, time: '',
    })), ...notices];
}

export function lockScreen(phone, { clock, draw, busy, error, queued }) {
    const notices = notifications(phone).slice(0, 3).map(item =>
        `<div class="lv-peek-notice">${icon(appIcon(phone.apps.find(a => a.key === item.key)), 19)}<span><b>${esc(item.from || item.app)}</b><small>${esc(item.text)}</small></span><time>${esc(item.time)}</time></div>`).join('');
    const action = error ? `<p role="alert">${esc(error)}</p>${btn('retry', '再试一次', 'lv-peek-away')}${phone ? btn('unlock', '看上次的', 'lv-link') : ''}`
        : btn('unlock', busy ? queued ? '正在解锁…' : '屏幕亮了…' : '上划或轻点解锁', 'lv-peek-unlock');
    return `${wallpaper(phone?.wallpaper, draw)}<div class="lv-peek-desk lv-peek-lock">
        ${icon('lock', 22)}<header><strong>${esc(clock.clock)}</strong><small>${esc(clock.date)}</small></header>
        ${phone?.scene ? `<p class="lv-peek-where">${esc(phone.scene)}</p>` : ''}
        <div class="lv-peek-notices">${notices}</div><footer role="status">${action}</footer>
        ${btn('put-back', '放回去', 'lv-peek-return')}</div>`;
}

export function desktop(phone, { clock, draw, seed, weibo = '微博' }) {
    const apps = [...phone.apps, { key: 'weibo', name: weibo }];
    const dock = ['messages', seed % 2 ? 'album' : 'notes', 'browser'];
    const grid = apps.filter(a => !dock.includes(a.key));
    grid.push(...grid.splice(0, seed % grid.length));
    const tile = app => {
        const chats = phone.pages.messages;
        const count = app.key === 'messages' && chats?.visit === phone.visits
            ? chats.rows.reduce((n, r) => n + (r.unread || 0), 0)
            : notifications(phone).filter(n => n.key === app.key).length;
        const badge = count ? `<em aria-label="${count} 条未读">${count}</em>` : '';
        return btn('app:' + app.key, `<i>${icon(appIcon(app), 26)}${badge}</i><span>${esc(app.name)}</span>`);
    };
    return `${wallpaper(phone.wallpaper, draw)}<div class="lv-peek-desk">
        <header><strong>${esc(clock.clock)}</strong><small>${esc(clock.date)}</small>${phone.readOnly ? '' : btn('fresh', icon('refresh', 18), 'lv-iconbtn', '看看有没有新动静')}</header>
        ${phone.stop?.text ? `<p class="lv-peek-stop"><b>${esc(phone.stop.app)}</b>　${esc(phone.stop.text)}</p>` : ''}
        <div class="lv-peek-apps">${grid.map(tile).join('')}</div>
        <div class="lv-peek-apps lv-peek-dock">${dock.map(key => tile(apps.find(a => a.key === key))).join('')}</div>
        ${btn('put-back', '放回去', 'lv-peek-return')}</div>`;
}
