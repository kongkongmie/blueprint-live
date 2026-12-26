// 空明手札 · 屏幕共用工具与常量（纯函数 + HTML 片段，无 DOM 副作用）。
import { safeHttpUrl, shownName } from '../../../src/apps/kit.js';
import { btn, esc, go, icon, portrait } from '../parts.js';

export const USER_STATUS_PRESETS = ['上班', '摸鱼', '加班中', '通勤路上', '在家休息', '准备睡了'];

/** 事件委托：data-act="op:arg" -> handlers[op](arg, button, event)。每次渲染重设，不累积监听。 */
export function wire(el, handlers, extra = {}) {
    el.onclick = e => {
        const b = e.target.closest?.('[data-act]');
        if (!b || b.disabled || !el.contains(b)) return;
        const raw = b.dataset.act;
        const i = raw.indexOf(':');
        const op = i < 0 ? raw : raw.slice(0, i);
        const h = handlers[op];
        if (h) { e.preventDefault(); return h(i < 0 ? '' : raw.slice(i + 1), b, e); }
    };
    el.oninput = extra.input ?? null;
    el.onchange = extra.change ?? null;
    el.onsubmit = extra.submit ? e => { e.preventDefault(); return extra.submit(e); } : null;
}

/** 打开外部链接前先问一句。 */
export function confirmVisit(ui, raw) {
    const url = safeHttpUrl(raw);
    if (!url) return;
    ui.sheet(`<h2>打开外部链接？</h2><p class="lv-caption">${esc(url)}</p><div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<a class="lv-btn lv-primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">确认打开</a></div>`, { ariaLabel: '打开外部链接' });
}

/** 故事时间串里取 hh:mm 和日期文本；没有就用现实时钟。 */
export function splitTime(text, nowMs = Date.now()) {
    const m = /(\d{1,2})[:：](\d{2})/.exec(text ?? '');
    if (m) {
        let h = Number(m[1]);
        if (h < 12 && /(下午|傍晚|晚上|夜里|夜晚)\s*$/.test(String(text).slice(0, m.index))) h += 12;
        return { clock: `${String(h).padStart(2, '0')}:${m[2]}`, date: String(text).replace(m[0], '').replace(/\s+/g, ' ').trim(), story: true };
    }
    const d = new Date(nowMs);
    return { clock: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, date: `${d.getMonth() + 1} 月 ${d.getDate()} 日`, story: false };
}

/** 结合三只钟与故事时间格式化页面展示用日期与时刻。 */
export function formatClockDisplay(clockState, storyNow) {
    if (clockState && clockState.clock) {
        if (clockState.worldMode === 'story_attached') {
            const st = splitTime(storyNow?.time);
            return st.story
                ? { clock: clockState.clock, date: st.date || clockState.displayDate, weekday: '', festival: '', period: clockState.period || '', story: true }
                : { clock: clockState.clock, date: clockState.displayDate || '手札', weekday: '', festival: '', period: clockState.period || '', story: false };
        }
        return {
            clock: clockState.clock,
            date: clockState.displayDate || '手札',
            weekday: clockState.weekday || '',
            festival: clockState.festival || '',
            period: clockState.period || '',
            story: true,
        };
    }
    return { ...splitTime(storyNow?.time), weekday: '', festival: '', period: '' };
}

export const dock = (active, unread) => `<nav class="lv-dock" aria-label="底栏">${[['home', 'home', '主屏'], ['list', 'chat', '消息'], ['diy', 'diy', '个性化'], ['lock', 'lock', '锁屏']]
    .map(([id, k, t]) => go(id, `<span>${icon(k, 22)}${id === 'list' && unread ? `<i class="lv-dockcount">${unread > 99 ? '99+' : unread}</i>` : ''}</span>${t}`, active === id ? 'lv-active' : '')).join('')}</nav>`;

export const socialNav = (active, unread) => `<nav class="lv-folionav" aria-label="往来导航">${[['list', '消息'], ['contacts', '通讯录']]
    .map(([id, t]) => go(id, `${icon(id, 22)}${id === 'list' && unread ? `<i class="lv-count">${unread > 99 ? '99+' : unread}</i>` : ''}${t}`, active === id ? 'lv-current' : '')).join('')}</nav>`;

export const offNote = ctx => (ctx.isEnabled() ? '' : `<div class="lv-note">蓝图 Live 已关闭 · 已存的纪事仍可读。${go('settings', '去开启', 'lv-link')}</div>`);
export const unreadOf = ctx => ctx.data.getContacts().reduce((n, c) => n + (c.isBrain ? 0 : ctx.data.getUnread(c.id)), ctx.data.brain?.get?.().unread ?? 0);
export const showError = (ctx, e) => ctx.ui.toast(e?.message ?? String(e));
export const openBrain = async (ctx, from) => {
    try {
        const id = await ctx.data.brain.open({ from, online: () => ctx.theme.prefs.onlineAssets !== false });
        ctx.ui.navigate(`chat/${id}`);
    } catch (error) { showError(ctx, error); }
};
/** 要先选是谁的入口：只有一位就直接去。 */
export function pickContact(ctx, title, onPick, { brain = false } = {}) {
    const { data, ui } = ctx, people = data.getContacts().filter(c => c.kind !== 'group' && (brain || !c.isBrain));
    if (brain && !people.some(c => c.isBrain)) people.push({ id: 'brain', name: data.brain?.get()?.name || '主脑', isBrain: true });
    if (!people.length) { ui.toast('先去通讯录加一位'); return ui.navigate('contacts'); }
    if (people.length === 1) return onPick(people[0].id);
    ui.sheet(`<h2>${esc(title)}</h2><div class="lv-whopick">${people.map((c, i) => btn('who:' + i, `${portrait(c, '', data.getContactAvatar?.(c.id) ?? '')}<b>${esc(shownName(c))}</b>${icon('right', 15)}`)).join('')}</div>${btn('close', '取消', 'lv-link')}`, {
        ariaLabel: title, wire: (sheet, close) => wire(sheet, { who: i => { close(); onPick(people[Number(i)].id); } }),
    });
}
export const run = async (ctx, p) => { const r = await p; if (r && r.ok === false) showError(ctx, r.error); return r; };

export const sub = (title, right = '') => `<div class="lv-rule"><h3>${esc(title)}</h3>${right}</div>`;
export const intro = (eyebrow, title, desc = '') => `<div class="lv-intro"><div><small>${esc(eyebrow)}</small><h1>${esc(title)}</h1>${desc ? `<p>${esc(desc)}</p>` : ''}</div></div>`;
export const chip = text => `<span class="lv-chip">${esc(text)}</span>`;
export const sw = (act, title, desc, on, disabled = false) => `<button type="button" class="lv-btn lv-switch" data-act="${esc(act)}" aria-pressed="${on}" ${disabled ? 'disabled' : ''}><span><b>${esc(title)}</b><small>${esc(desc)}</small></span><span class="lv-knob" aria-hidden="true"></span></button>`;

export function avatarFieldHTML({ title, faceHTML, collapsible = false, inputName, fileAttr, resetAct, value = '', placeholder = '' }) {
    return `<div class="lv-avatar-edit"><div data-avatar-preview>${faceHTML}</div><div class="lv-avatar-inputs">`
        + (collapsible ? `<details><summary>${esc(title)} ${icon('down', 14)}</summary>` : '')
        + `<label class="lv-field">${collapsible ? '' : esc(title)}<input aria-label="${esc(title)}" name="${esc(inputName)}" value="${esc(value)}" placeholder="${esc(placeholder)}"></label>`
        + (collapsible ? '</details>' : '')
        + `<div class="lv-options"><label class="lv-btn lv-paperbtn lv-avatar-file">选择本地图片<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" ${fileAttr} class="lv-filepick"></label>`
        + `${btn(resetAct, '恢复默认', 'lv-paperbtn')}</div></div></div>`;
}

export function readAvatarFile(file, maxBytes = 1024 * 1024) {
    return new Promise((resolve, reject) => {
        if (!file) { reject(new Error('没有选中图片文件')); return; }
        if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type || '')) {
            reject(new Error('请选择 PNG / JPG / WebP / GIF 格式的图片'));
            return;
        }
        if (file.size > maxBytes) {
            reject(new Error('图片太大（请选 1MB 以内的图片）'));
            return;
        }
        const Reader = globalThis.FileReader;
        if (typeof Reader !== 'function') { reject(new Error('当前环境不支持读取本地图片')); return; }
        const r = new Reader();
        r.onload = () => resolve(String(r.result || ''));
        r.onerror = () => reject(new Error('读取图片失败'));
        r.readAsDataURL(file);
    });
}

/** 「进行中」：顶部细纸条 + 收尾（失败由调用方 catch / toast）。内核没有 ui.busy 时静默跳过。 */
export async function withBusy(ctx, text, fn) {
    const end = ctx.ui.busy?.(text);
    try { return await fn(); } finally { end?.(); }
}
