import { btn, esc } from '../parts.js';

const fields = { total:'总预算 / T', recent:'近期原文 / T', floors:'最近正文回复数', small:'小总结触发 / T', large:'大总结触发 / T' };
const button = (key,label) => btn(key,label,'lv-paperbtn');
const note = t => '<p style="margin:0;line-height:1.6;color:var(--lv-ink-soft)">' + esc(t) + '</p>';
const area = (id,text,rows = 6) => '<textarea class="lv-textarea" rows="' + rows + '" name="' + id + '">' + esc(text) + '</textarea>';

export function openPlot({ data, ui }, page = 'read', index = 0) {
    const v = data.plotMemory();
    if (!v) return;
    const developer = v.developer === true;
    if (!developer && page === 'send') page = 'read';
    const c = v.config, floor = v.floors[index], items = [];
    function article(item,title) {
        if (!item) return note('尚未归档。小总结会先按楼保存。');
        const id = items.push(item)-1;
        return '<h3>' + esc(title) + '</h3>' + note(new Date(item.at).toLocaleString())
            + '<div style="white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.75;font-family:var(--lv-font-serif);font-size:1.12em">' + esc(item.text || '本段无持续影响') + '</div>'
            + (v.editable ? button('edit'+id,'编辑') + (item.retry ? button('redo'+id,'重算本段') : '') : '');
    }
    const nav = '<div class="lv-options">' + [['read','总览'],['floor','逐楼'],...(developer ? [['send','注入']] : []),['rules','设置']].map(([key,title]) =>
        btn(key,title,page === key ? 'lv-primary' : 'lv-paperbtn')).join('') + '</div>';
    let body = '';
    if (page === 'read') {
        body = (developer ? note('已计入约 ' + v.used + ' / ' + c.total + ' T　长期 ' + v.long + ' / ' + c.long + ' T')
            + note('距小总结 ' + v.remaining + ' T　距大总结 ' + (v.due ? 0 : Math.max(0,c.large-v.pending)) + ' T')
            + note('未覆盖 ' + v.uncovered + ' T　已小结待归档 ' + v.covered + ' T · ' + (v.status || '暂无整理记录')) : '')
            + article(v.book,'手机大总结' + (developer ? ' · 已覆盖 ' + (v.book?.count ?? 0) + ' 段' : ''))
            + note('翻楼不请求。未覆盖原文跨楼累计，达阈值后下次手机互动整理。不同知情范围会分开发轻量请求。')
            + (v.editable && v.small ? button('manual','整理未覆盖原文 · 约 ' + v.small + ' T') : '')
            + (v.editable && v.large ? button('large','更新大总结 · 约 ' + v.large + ' T') : '');
    } else if (page === 'floor') {
        body = floor ? '<label class="lv-field">正文摘要<select name="floor">' + v.floors.map((f,i) =>
            '<option value="' + i + '"' + (i===index?' selected':'') + '>phone' + f.label + ' · 第 ' + (i+1) + ' 页</option>').join('') + '</select></label>'
            + (developer ? note('未覆盖 ' + floor.tail + ' T · 距小总结 ' + Math.max(0,c.small-floor.tail) + ' T') : '')
            + floor.parts.map((p,i) => article(p,floor.label + '-' + (i+1) + (developer ? '　' + (p.start+1) + '–' + p.end + ' 条 · ' + (p.archived?'已归档':'待归档') : ''))).join('')
            : note('还没有有效互动。');
    } else if (page === 'send') {
        body = note('正常正文请求 · 估算 ' + v.used + ' T') + area('preview',v.text,12) + button('copy','复制');
    } else {
        body = note('近期原文或楼数填 0 关闭原文。总预算至少 500 T，给长期至少留 300 T。词条清空恢复默认。')
            + Object.entries(fields).map(([k,label]) => '<label class="lv-field">' + label + '<input type="number" name="' + k + '" value="' + c[k] + '"></label>').join('')
            + (developer ? '<h3>同层纪事 · phone</h3>' + area('phone',v.prompts.phone,9)
            + '<h3>同层记忆 · 大总结</h3>' + area('phone_summary',v.prompts.phone_summary,9) : '')
            + btn('save','保存设置','lv-primary');
    }
    const again = () => openPlot({data,ui},page,index);
    const el = ui.sheet('<h2>剧情记忆</h2>' + nav + (v.pressure ? note('预算紧张，未覆盖原文有节选，下次手机互动优先整理。') : '') + (v.overflow ? note('长期记忆超限，暂只带未覆盖原文。请缩短大总结或增加预算。') : '')
        + (!v.editable ? note('当前只读，请回到最新楼并等待生成结束。') : '') + '<div class="lv-formstack">' + body + '</div>' + button('close','关闭'));
    if (!el) return;
    const field = name => el.querySelector('[name="' + name + '"]');
    if (field('preview')) field('preview').readOnly = true;
    if (field('floor')) field('floor').onchange = e => openPlot({data,ui},page,+e.target.value);
    const error = e => ui.toast(e.message);
    el.addEventListener('click',async e => {
        const a = e.target.closest('[data-act]')?.dataset.act;
        if (!a) return;
        try {
            if (['read','floor','send','rules'].includes(a)) return openPlot({data,ui},a,index);
            if (a === 'close') return ui.closeSheet();
            if (a === 'copy') { await navigator.clipboard.writeText(v.text); return ui.toast('已复制'); }
            if (a === 'save') {
                const plot = Object.fromEntries([...Object.keys(fields),...(developer ? ['phone','phone_summary'] : [])].map(k => [k,field(k).value]));
                // 仅全局开发者模式显示词条与调试内容。
                await data.updateSettings({ rules:{ plot } });
                return again();
            }
            const item = items[+a.slice(4)];
            const editing = a.startsWith('edit');
            const redo = a.startsWith('redo');
            if (!editing && !redo && !['manual','large'].includes(a)) return;
            const panel = ui.sheet(editing ? '<h2>编辑纪事</h2>' + note('只改摘要。修改已归档分段会使依赖它的大总结失效。')
                + area('draft',item.text,10) + (item.previous != null ? button('restore','填回上一版') : '') + button('accept','保存')
                : '<h2>确认调用模型？</h2>' + note('使用已配置的副 API 或主线路，输入约 ' + (redo ? item.estimate : v[a === 'large'?'large':'small']) + ' T，另计输出。') + button('accept','确认调用'));
            panel.insertAdjacentHTML('beforeend',button('cancel','返回'));
            const draft = panel.querySelector('textarea');
            panel.onclick = async event => {
                const b = event.target.closest('[data-act]');
                if (!b) return;
                if (b.dataset.act === 'cancel') return again();
                if (b.dataset.act === 'restore') { draft.value = item.previous; return; }
                if (editing && !draft.value.trim() && b.textContent !== '确认保存为空') { b.textContent = '确认保存为空'; return; }
                b.disabled = true;
                try {
                    if (editing) await item.edit(draft.value);
                    else if (redo) await item.retry();
                    else await v.run(a);
                    if (panel.isConnected) again();
                } catch (err) { b.disabled = false; error(err); }
            };
        } catch (err) { error(err); }
    });
}
