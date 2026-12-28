// 给微博、朋友圈改名，写一句这里都是什么人。动态页右上角和设置里的「动态」共用。
import { ABOUT_MAX, DEFAULT_NAMES, NAME_MAX } from '../../../src/apps/feed-view.js';
import { btn, esc, icon } from '../parts.js';
import { showError, wire } from './shared.js';

export function editAppName(ctx, app, done = () => {}) {
    const { data, ui } = ctx, { names } = data.feed, now = names.get(app);
    const save = async (next, close) => {
        try { await names.set(app, next); close(); done(); }
        catch (error) { showError(ctx, error); }
    };
    ui.sheet(`<form class="lv-feed-editor"><h2>给${esc(now.label)}改名</h2>
        <label class="lv-field">名字<input name="name" maxlength="${NAME_MAX}" autocomplete="off" value="${esc(now.name)}" placeholder="${DEFAULT_NAMES[app]}"></label>
        <label class="lv-field">这里都是什么人<textarea name="about" rows="3" maxlength="${ABOUT_MAX}" placeholder="${app === 'weibo' ? '里面都是极客和黑客，说话带行话' : '都是一个剧组的人，天天熬大夜'}">${esc(now.about)}</textarea></label>
        ${now.name || now.about ? btn('reset', '恢复默认', 'lv-link') : ''}
        <div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button class="lv-primary" type="submit">保存</button></div></form>`, {
        ariaLabel: `给${now.label}改名`,
        wire: (sheet, close) => wire(sheet, { reset: () => save({}, close) }, { submit: e => {
            const f = new FormData(e.target);
            return save({ name: f.get('name'), about: f.get('about') }, close);
        } }),
    });
}

/** 设置里的两行：现在叫什么，点开就改。 */
export const appNameRows = data => ['weibo', 'moments'].map(app => {
    const { label, about } = data.feed.names.get(app);
    return btn('app-name:' + app, `<span><b>${esc(label)}</b><small>${esc(about || '改名字，写写里面都是什么人')}</small></span>${icon('right', 16)}`, 'lv-setlink');
}).join('');
