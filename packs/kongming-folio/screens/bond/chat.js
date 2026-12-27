import { btn, esc, icon } from '../../parts.js';
import { wire } from '../shared.js';
import { applyBond, bondView } from './state.js';

export function bondNote(msg, v, enabled) {
    const deleted = msg.bondNote === 'deleted';
    const action = deleted && enabled && v.theirs === 'deleted' && v.mine === 'ok'
        ? v.pendingMine
            ? (v.pendingMine.retryable ? btn('apply', '重试好友申请', 'lv-link') : '<strong>等 TA 回应</strong>')
            : v.canRequest ? btn('apply', '发送好友申请', 'lv-link') : ''
        : '';
    return `<div class="lv-bond-note" data-msg="${esc(msg.id)}">${deleted ? '对方还不是你的好友，先发送好友申请' : '消息已发出，但被对方拒收了'}${action}</div>`;
}

export function composerBond(page, v) {
    const state = bondView(page.data, v.contact);
    if (!page.data.bond) return;
    const bar = page.el.querySelector('[data-bond-bar]');
    const mine = state?.mine;
    const blocked = mine === 'blocked';
    const hide = blocked || mine === 'deleted';
    bar.parentElement?.classList.toggle('lv-bond-closed', hide);
    bar.innerHTML = hide ? `<div class="lv-bond-actions">${blocked ? '已拉黑 TA' : '已删除好友'}
        ${v.enabled && !page.locked() ? btn(!blocked && state.pendingMine?.retryable ? 'apply' : 'reconnect', blocked ? '移出黑名单' : state.pendingMine?.retryable ? '重试好友申请' : '加回', 'lv-paperbtn') : ''}</div>` : '';
}

export function chatBondHandlers({ ctx, data, id, ctl }) {
    const current = () => bondView(data, ctl.view().contact);
    return {
        reconnect: (_, b) => {
            const mine = current()?.mine;
            if (mine === 'blocked' || mine === 'deleted') return applyBond(ctx, b, () =>
                mine === 'blocked' ? data.bond.unblock(id) : data.bond.addBack(id), result => { if (result === false) openRequest(ctx, id); });
        },
        apply: (_, button) => current()?.pendingMine?.retryable
            ? applyBond(ctx, button, () => data.bond.request(id, current().pendingMine.lines))
            : openRequest(ctx, id),
    };
}

export function openRequest(ctx, id) {
    const { data, ui } = ctx;
    const allowed = () => {
        const v = data.bond.view(id);
        return !v.pendingMine && v.canRequest && data.isEnabled();
    };
    if (!allowed()) return;
    const lines = [''];
    let sending = false;
    const paint = () => ui.sheet(`<h2>发送好友申请</h2>
        ${lines.map((l, i) => `<div class="lv-bond-line"><textarea rows="2" aria-label="留言 ${i + 1}" placeholder="写一句留言">${esc(l)}</textarea>${btn('drop:' + i, icon('close', 16), 'lv-iconbtn', '删除留言 ' + (i + 1))}</div>`).join('')}
        ${lines.length < 3 ? btn('more', '＋ 添加留言', 'lv-link') : ''}
        <div class="lv-sheetactions">${btn('close', '取消')}${btn('send', '发送', 'lv-primary')}</div>`,
    { ariaLabel: '发送好友申请', wire: (sheet, close) => {
        const values = () => lines.map(s => s.trim()).filter(Boolean);
        const sync = () => {
            lines.splice(0, lines.length, ...Array.from(sheet.querySelectorAll('textarea'), t => t.value));
            sheet.querySelector('[data-act="send"]').disabled = sending || !values().length;
        };
        sync();
        wire(sheet, {
            more: () => { if (lines.length < 3) lines.push(''); paint()?.querySelectorAll('textarea').item(lines.length - 1)?.focus(); },
            drop: i => { lines.splice(Number(i), 1); if (!lines.length) lines.push(''); paint(); },
            send: (_, b) => {
                if (sending) return;
                if (!allowed()) return close();
                sending = true;
                sheet.querySelectorAll('textarea,button:not([data-act="send"])').forEach(t => { t.disabled = true; });
                if (values().length) return applyBond(ctx, b, () => data.bond.request(id, values()), () => {
                    close();
                    if (data.bond.view(id).pendingMine) ui.toast('等 TA 回应');
                }).finally(() => {
                    sending = false;
                    if (sheet.isConnected) sheet.querySelectorAll('textarea,button').forEach(t => { t.disabled = false; });
                });
            },
        }, { input: sync });
    } });
    paint();
}
