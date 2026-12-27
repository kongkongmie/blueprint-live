import { hydrate } from './cards.js';
import { btn, esc, heading } from '../../parts.js';
import { wire } from '../shared.js';

export const row = html => `<div class="lv-pz-row">${html}</div>`;
export const box = html => `<section class="lv-pz-box">${html}</section>`;
export const field = (label, name, value = '', max = 256) => `<label class="lv-field">${label}<input name="${name}" maxlength="${max}" autocomplete="off" value="${esc(value)}"></label>`;
export const check = (name, label) => `<label class="lv-pz-check"><input type="checkbox" name="${name}"><span>${label}</span></label>`;
export const stamp = time => new Date(Number(time) * 1000).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// 按钮只携带本页的序号。外来 id 不进选择器、路由、事件名。
export function view(el, ctx) {
    const { ui, data: { plaza: api } } = ctx;
    let live = true, actions = [], busy = false;
    const active = () => live && ctx.isEnabled();
    const get = name => el.querySelector(`[name="${name}"]`);
    function htmlButton(label, fn, cls) {
        return btn('pz:' + (actions.push(fn) - 1), label, cls);
    }
    const button = (label, fn, cls = 'lv-link') => htmlButton(esc(label),fn,cls);
    function paint(title, body, back, right = '', scroll = 0) {
        if (!live) return;
        el.innerHTML = heading({ title, backAction: back ? 'pz:' + (actions.push(back) - 1) : '', right }) +
            `<div class="lv-scroll lv-folio lv-pz">${body}</div>`;
        hydrate(el,api);
        el.lastElementChild.scrollTop = scroll;
    }
    const reset = () => { actions = []; };
    function confirm(title, fn, label = '确认') {
        ui.sheet(`<h2>${esc(title)}</h2><div class="lv-sheetactions">${btn('close','取消','lv-paperbtn')}${btn('sure',label,'lv-primary')}</div>`, {
            ariaLabel: title, wire: (sheet, close) => wire(sheet, { sure: () => { close(); void run(fn); } }),
        });
    }
    async function run(fn, target) {
        if (!live || busy) return;
        busy = true;
        if (target) target.disabled = true;
        try { await fn(); }
        catch (e) {
            if (!live) return;
            ui.toast(e.message);
            if ((!api.state().bound || !api.state().agreed) && !get('code') && !get('sharing')) ui.refresh();
        } finally { busy = false; if (target) target.disabled = false; }
    }
    function paginate(load, append) {
        const pane = el.lastElementChild;
        if (!load) return;
        const more = async () => { await load(); if (active() && pane === el.lastElementChild) append(); };
        const footer=pane.querySelector('.lv-pz-compose');
        (footer || pane).insertAdjacentHTML(footer?'beforebegin':'beforeend', button('加载更多', more, 'lv-pz-more lv-paperbtn'));
        pane.onscroll = () => {
            if (pane.scrollTop > 0 && pane.scrollHeight - pane.scrollTop - pane.clientHeight < 4) {
                pane.onscroll = null; void run(more);
            }
        };
    }
    wire(el, { pz: (i, b) => run(() => actions[i](b), b) });
    ui.onLeave(() => { live = false; api.releaseImages?.(); });
    ui.onRefresh(() => { if (!ctx.isEnabled()) ui.refresh(); });
    return { el, ctx, ui, api, active, reset, htmlButton, button, paint, confirm, run, get, paginate, top: () => el.lastElementChild.scrollTop };
}
