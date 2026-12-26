// TA 的手机 · 桌面：壁纸、手机怎么到你手上、停在哪、通知和一排 App。
import { fakePhoto } from '../../fake-photo.js';
import { btn, esc, icon } from '../../parts.js';

const ICONS = { messages: 'chat', album: 'layers', notes: 'pen', browser: 'search', weibo: 'weibo' };
const FORM_ICONS = { list: 'archive', notes: 'book', photos: 'camera', timeline: 'schedule' };
export const appIcon = app => ICONS[app?.key] ?? FORM_ICONS[app?.form] ?? 'bell';

/** 壁纸没洗出来时，用描述算出来的失焦颜色铺满；洗过的用真图。 */
export function wallpaper(desc, draw) {
    const src = desc && draw?.available ? draw.of(desc).src : '';
    return `<div class="lv-peek-wall" aria-hidden="true">${src ? `<img alt="" src="${esc(src)}">` : fakePhoto({ desc: desc || '夜里的窗' }).replace(/<figcaption>[\s\S]*<\/figcaption>/, '')}</div>`;
}

function badge(phone, app) {
    const page = phone.pages[app.key];
    const count = app.key !== 'messages' ? 0 : page ? page.rows.reduce((n, row) => n + (row.unread || 0), 0) : phone.notices.filter(item => item.key === 'messages').length;
    return count ? `<em aria-label="${count} 条未读">${count}</em>` : '';
}

const open = (key, inner, cls, title) => (key ? btn('app:' + key, inner, cls, title) : `<div class="${cls}">${inner}</div>`);

export function desktop(phone, { clock, draw }) {
    const app = key => phone.apps.find(item => item.key === key);
    const notice = item => open(item.key, `${icon(appIcon(app(item.key)), 19)}<span><b>${esc(item.from || item.app)}</b><small>${esc(item.text)}</small></span><time>${esc(item.time)}</time>`, 'lv-peek-notice');
    const half = phone.draft && !phone.draft.sent ? btn('mine', `${icon('chat', 19)}<span><b>给「${esc(phone.remark.text || '你')}」的消息</b><small>写了一半，还没发出去</small></span>`, 'lv-peek-notice') : '';
    const stop = phone.stop?.text ? `<p class="lv-peek-stop"><b>${esc(phone.stop.app || '屏幕上')}</b>　${esc(phone.stop.text)}</p>` : '';
    return `${wallpaper(phone.wallpaper, draw)}<div class="lv-peek-desk">
        <header><strong>${esc(clock.clock)}</strong><small>${esc(clock.date)}</small>${phone.readOnly ? '' : btn('fresh', icon('refresh', 18), 'lv-iconbtn', '看看有没有新动静')}</header>
        ${phone.scene ? `<p class="lv-peek-where">${esc(phone.scene)}</p>` : ''}${stop}
        <div class="lv-peek-notices">${half}${phone.notices.map(notice).join('')}</div>
        <div class="lv-peek-apps">${[...phone.apps, { key: 'weibo', name: '微博' }].map(item =>
            btn('app:' + item.key, `<i>${icon(appIcon(item), 25)}${badge(phone, item)}</i><span>${esc(item.name)}</span>`)).join('')}</div>
        ${btn('put-back', `${icon('back', 17)}放回去`, 'lv-peek-away')}</div>`;
}
