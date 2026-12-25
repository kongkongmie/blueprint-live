// 空明手札 · 成就：最上面是「手机里的人」，往下按四组列。没拿到的看得见条件，秘密的只有问号。
import { TIERS } from '../../../src/apps/kit.js';
import { btn, esc, heading, icon, portrait } from '../parts.js';
import { offNote, showError, sub, wire } from './shared.js';

const count = String;
const day = text => text.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1.$2.$3');
const WHO = {
    total: ['你找谁最多', p => `来往 ${count(p.n)} 条`],
    opens: ['谁先开口最多', p => `先开口 ${count(p.n)} 次`],
    late: ['和谁聊得最晚', p => `最晚 ${p.at}`],
    days: ['认识最久的是谁', p => (p.n ? `认识 ${count(p.n)} 天` : '今天认识')],
};

/** 设置里「我的身份」下面的一行。 */
export const featRow = data => {
    const { got, total } = data.feats.summary();
    return btn('go:feats', `<span>成就</span><b>${got} / ${total}</b>${icon('right', 15)}`, 'lv-idrow', '成就');
};

const mark = tier => `<i class="lv-featmark" aria-hidden="true">${'<u></u>'.repeat(tier)}</i>`;
function featItem(item) {
    const state = item.got ? (item.date ? day(item.date) : '早先') : item.goal > 1 ? `${count(item.have)} / ${count(item.goal)}` : '';
    const body = `${mark(item.tier)}<span><b>${esc(item.name)}${item.worn ? '<em>挂着</em>' : ''}</b><small>${esc(item.how)}</small></span><time>${state}</time>`;
    return item.got ? `<li data-got>${btn('feat:' + item.id, body)}</li>` : `<li><div>${body}</div></li>`;
}

export function feats(el, ctx) {
    const { data, ui } = ctx;
    let view;
    const person = ({ key, who, ...value }) => {
        const [label, text] = WHO[key];
        const face = (who.here && data.getContactAvatar?.(who.id)) || who.avatar;
        return `<li>${portrait(who, '', face)}<span><small>${label}</small><b>${esc(who.name)}</b></span><em>${text(value)}</em></li>`;
    };
    const paint = () => {
        const top = el.querySelector('.lv-feats')?.scrollTop ?? 0;
        view = data.feats.get();
        const groups = view.groups.map(({ title, items }) => {
            const hidden = items.filter(item => item.hidden).length;
            const shown = items.filter(item => !item.hidden);
            return `<section>${sub(title, `<small>${shown.filter(item => item.got).length} / ${items.length}</small>`)}
                ${shown.length ? `<ul class="lv-featlist">${shown.map(featItem).join('')}</ul>` : ''}
                ${hidden ? `<p class="lv-feathidden" role="img" aria-label="还有 ${hidden} 枚未解锁">${'<i>?</i>'.repeat(hidden)}</p>` : ''}</section>`;
        }).join('');
        el.innerHTML = `${heading({ title: '成就', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll lv-feats">${offNote(ctx)}
            <section class="lv-featpeople"><h2>手机里的人</h2>${view.people.length ? `<ul>${view.people.map(person).join('')}</ul>` : '<p>还没和谁聊起来。</p>'}</section>
            <p class="lv-feattotal"><b>${view.got}</b><span>枚已拿到，共 ${view.total} 枚</span></p>${groups}</div>`;
        el.querySelector('.lv-feats').scrollTop = top;
    };
    paint();
    ctx.on('feats:changed', () => { if (!el.ownerDocument || el.querySelector('.lv-feats')) paint(); });
    ui.onRefresh(() => {}); // 别的消息进来不重画，免得翻到一半跳回去

    wire(el, { feat: id => {
        const item = view.groups.flatMap(group => group.items).find(entry => entry.id === id);
        if (!item) return;
        ui.sheet(`<div class="lv-featcard">${mark(item.tier)}<h2>${esc(item.name)}</h2><p>${esc(item.how)}</p>
            <small>${TIERS[item.tier]} · ${item.date ? day(item.date) + ' 拿到' : '早先就做到了'}</small></div>
            <div class="lv-sheetactions">${ctx.isEnabled() ? btn('wear', item.worn ? '从编号旁摘下' : '挂在编号旁', 'lv-paperbtn') : ''}${btn('close', '好', 'lv-primary')}</div>`, {
            ariaLabel: item.name, wire: (sheet, close) => wire(sheet, { wear: async () => {
                try { await data.feats.wear(item.worn ? '' : item.id); close(); ui.toast(item.worn ? '已摘下' : '已挂在蓝图编号旁边'); }
                catch (error) { showError(ctx, error); }
            } }),
        });
    } });
}
