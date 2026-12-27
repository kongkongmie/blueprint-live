import { btn, esc } from '../../parts.js';
import { wire } from '../shared.js';
import { fragment } from './cards.js';
import { box, field, row, stamp } from './view.js';

const reasons = new Map([['minor','涉及未成年人'],['privacy','真人隐私'],['spam','骚扰或垃圾内容'],['other','其他']]);
export function controls(v, kind, item, removed) {
    const { button, confirm, ui, api, me } = v;
    function report() {
        ui.sheet('<h2>举报原因</h2>' + [...reasons].map(([key,title]) => btn('reason:'+key,title,'lv-paperbtn lv-pz-reason')).join(''), {
            ariaLabel: '举报', wire: (sheet, close) => wire(sheet, { reason: key => {
                close(); void v.run(async () => { await api.report(kind,item.id,key); ui.toast('已举报'); });
            } }),
        });
    }
    return button('举报',report) + (item.mine ? button('删除',() => confirm('删除后无法恢复，确定删除吗？', async () => {
        await api.remove(kind,item.id); if (v.active()) removed();
    })) : '') + (me.owner ? button('查作者',async () => {
        const info = await api.inspect(kind,item.id);
        if (v.active()) ui.sheet(`<h2>作者</h2><p>${esc(info.author)}</p>` + btn('close','关闭','lv-paperbtn'), { ariaLabel: '作者' });
    }) : '');
}
export async function owner(v, back) {
    if (v.me.owner !== true) return;
    const { api, paint, button, reset, get, ui } = v;
    let page = await api.reports();
    const moderate = (label, input) => button(label, () => v.confirm(`确定${label}？`, async () => {
        await api.moderate(typeof input === 'function' ? input() : input); ui.toast('已处理');
        if (v.active()) return owner(v, back);
    }));
    function show(y = 0) {
        reset();
        const cards = page.items.map(r => {
            const target = r.comment ? { kind:'comment',id:r.comment } : { kind:'post',id:r.post };
            return box(row(`<b>${reasons.get(r.reason) ?? '其他'} · ${r.hidden ? '已收起' : '可见'}</b><small>${stamp(r.time)}</small>`) +
                `<p>举报人 ${esc(r.reporter)}<br>作者 ${esc(r.author)}</p><details><summary>查看内容（可能含成人内容）</summary><p>${esc(r.text || r.note)}</p>${fragment(r.card,r.type,false,v.ctx.data)}</details>` +
                row(moderate('恢复',{...target,action:'restore'}) + moderate('删除',{...target,action:'delete'}) + moderate('禁言',{action:'mute',member:r.author})));
        });
        paint('站长管理',box(field('Discord ID','member','',22) + row(['mute','unmute'].map((action,i) =>
            moderate(i ? '解除禁言' : '禁言',() => ({ action,member:get('member').value.trim() }))).join(''))) + (cards.join('') || '暂无举报'),back,'',y);
        v.paginate(page.cursor && (async () => { const next = await api.reports(page.cursor); page.items.push(...next.items); page.cursor = next.cursor; }), () => show(v.top()));
    }
    show();
}
