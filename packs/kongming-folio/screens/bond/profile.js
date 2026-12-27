import { btn } from '../../parts.js';
import { wire } from '../shared.js';
import { applyBond, bondView } from './state.js';

export function profileBond(ctx, c, again) {
    const { data, ui } = ctx;
    const v = ctx.isEnabled() && bondView(data, c);
    if (!v) return { html: '' };
    const labels = { remove: '删除好友', block: '拉黑', unblock: '移出黑名单', restore: '恢复好友关系' };
    const actions = v.mine === 'blocked' ? ['unblock'] : v.mine === 'deleted' ? ['block'] : ['remove', 'block'];
    if (v.mine !== 'ok' || v.theirs !== 'ok') actions.push('restore');
    const change = (key, b) => applyBond(ctx, b, () => data.bond[key](c.id), again);
    return {
        html: `<div class="lv-bond-actions">${actions.map(k => btn('relation:' + k, labels[k], 'lv-paperbtn')).join('')}</div>`,
        relation(key, b) {
            if (!actions.includes(key)) return;
            if (key !== 'remove' && key !== 'block') return change(key, b);
            ui.sheet(`<h2>${labels[key]}？</h2><p>${key === 'remove' ? 'TA 还能发来好友申请。' : 'TA 的消息和申请会被拦下。'}聊天记录会保留。</p>
                <div class="lv-sheetactions">${btn('cancel', '取消', 'lv-paperbtn')}${btn('confirm', labels[key], 'lv-primary lv-life-danger')}</div>`,
            { ariaLabel: labels[key], wire: s => wire(s, { cancel: again, confirm: (_, button) => change(key, button) }) });
        },
    };
}
