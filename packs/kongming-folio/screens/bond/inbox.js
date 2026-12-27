import { shownName } from '../../../../src/apps/kit.js';
import { btn, esc, portrait } from '../../parts.js';
import { wire } from '../shared.js';
import { applyBond, watchBond } from './state.js';

const answers = { accepted: '通过', declined: '拒绝', ignored: '不理' };
const results = { accepted: '已通过', declined: '已拒绝', ignored: '已忽略' };

export function requestRows(data, entries, held) {
    return entries.map((r, i) => {
        const c = data.getContact(r.contactId);
        if (!c || c.isBrain || c.kind === 'group') return '';
        const pending = r.status === 'pending';
        const buttons = held ? btn('release:' + i, '移出黑名单', 'lv-paperbtn')
            : Object.entries(answers).map(([k, label]) => btn(k + ':' + i, label, k === 'accepted' ? 'lv-primary' : 'lv-link')).join('');
        return `<article class="lv-bond-entry${pending ? '' : ' lv-bond-past'}">
            ${portrait(c, '', data.getContactAvatar?.(c.id))}
            <div><b>${esc(shownName(c))}</b>${r.lines.map(l => `<p>${esc(l)}</p>`).join('')}
            ${pending ? `<div class="lv-bond-actions">${buttons}</div>` : `<small>${results[r.status]}</small>`}</div></article>`;
    }).join('');
}

export function mountInbox(ctx, el) {
    const { data } = ctx;
    if (!data.bond) return {};
    let sheet;
    function refresh() {
        const { list, held, count } = data.bond.inbox();
        const badge = el.querySelector('[data-bond-count]');
        if (badge) badge.textContent = count || '';
        if (!sheet?.isConnected) return;
        const main = sheet.querySelector('[data-bond-list]');
        const folded = sheet.querySelector('[data-bond-held]');
        main.innerHTML = requestRows(data, list, false) || '<p class="lv-note">暂无好友申请</p>';
        folded.hidden = !held.length;
        folded.querySelector('div').innerHTML = requestRows(data, held, true);
        const handle = key => (i, b) => {
            const r = (key === 'release' ? held : list)[i];
            return applyBond(ctx, b, () => key === 'release' ? data.bond.unblock(r.contactId)
                : data.bond.answer(r.contactId, r.id, key), refresh);
        };
        wire(main, Object.fromEntries(Object.keys(answers).map(k => [k, handle(k)])));
        wire(folded, { release: handle('release') });
    }
    watchBond(ctx, refresh);
    return {
        refresh,
        top: '<div data-bond-list></div>',
        bottom: '<details data-bond-held><summary>被拦下的</summary><div></div></details>',
        attach(node) { sheet = node; refresh(); },
    };
}
