// 空明手札 · 最近发出的请求：真正发给模型的全文，和模型回的原话。
import { btn, empty, esc, heading } from '../parts.js';
import { ROUTE_NAMES, lineTitle } from './line-check.js';
import { wire } from './shared.js';
import { messageTokens } from '../../../src/apps/kit.js';

const roleNames = { system: '系统', user: '用户', assistant: 'AI' };
const routes = { ...ROUTE_NAMES, direct: '自己接的线路', vision: '识图线路', 'story-main':'酒馆正文线路' };
const time = at => new Date(at).toLocaleTimeString('zh-CN', { hour12: false });
const size = row => `${row.exact ? '' : '约 '}${row.input.toLocaleString('en-US')} token`;
const result = row => row.prepared ? '组装完成，未核实发送' : row.ok ? '收到回复' : row.kind === 'cancelled' ? '中途停了' : '没成功';
// 小标题加粗，长档案里一眼能找到每一块。
const body = text => `<pre class="lv-promptpre">${esc(text).replace(/^(【[^】\n]+】|#{1,3} .+)/gm, '<b>$1</b>')}</pre>`;
const box = (title, text, open) => `<details class="lv-promptbox"${open ? ' open' : ''}><summary>${esc(title)}</summary>${body(text)}</details>`;
const firstLine = text => text.includes('<blueprint_archive>') ? '档案与记忆' : text.trim().split('\n')[0].slice(0, 18);
const wholeText = row => [...row.messages.map(m => `［${roleNames[m.role] ?? m.role}］\n${m.content}`), `［模型回的］\n${row.reply || '（没有）'}`].join('\n\n');

function listPage(rows) {
    if (!rows.length) return empty({ title: '还没有请求', desc: '打开酒馆或刷新之后发出去的才会记在这里。' });
    return `<ul class="lv-sentlist">${rows.map(row => `<li>${btn('open:' + row.id,
        `<b>${esc(row.title)}</b><span>${size(row)}</span><small>${esc([time(row.at), lineTitle(row.line)].filter(Boolean).join(' · '))}</small><small${row.ok ? '' : ' data-bad'}>${result(row)}</small>`)}</li>`).join('')}</ul>`;
}

function detailPage(row) {
    return `<p class="lv-note">${esc([time(row.at), routes[row.route] ?? row.route, lineTitle(row.line), `${row.prepared ? '组装' : '发出'}${row.exact ? ' ' : ''}${size(row)}`, `${row.exact ? '' : '约 '}输出 ${row.output ?? '—'} token`, row.line?.model && `模型 ${row.line.model}`, row.finishReason && `结束 ${row.finishReason}`,  Number.isFinite(row.ms) && `用了 ${(row.ms / 1000).toFixed(1)} 秒`, result(row) + (row.message ? `：${row.message}` : '')].filter(Boolean).join(' · '))}</p>
        ${row.carried.length ? `<h3>档案里带了</h3><p class="lv-roundextra">${row.carried.map(name => `<span>${esc(name)}</span>`).join('')}</p>` : ''}
        <h3>${row.prepared ? '正文注入后 · 最终发送前观察点' : '发出去的'}</h3>${row.messages.map((m, i) => box(`${i + 1} · ${roleNames[m.role] ?? m.role} · 约 ${messageTokens([m])} T · ${firstLine(m.content)}`, m.content)).join('')}
        <h3>${row.prepared ? '仅记录正文组装，不记录酒馆模型回复' : '模型回的'}</h3>${row.sections.length ? row.sections.map(part => box(part.title || '开头', part.text, true)).join('') : '<p class="lv-note">没有收到内容。</p>'}`;
}

export function requestLog(el, ctx) {
    if (ctx.data.getSettings().developerMode !== true) { ctx.ui.navigate('settings/developer'); return; }
    const { ui, data } = ctx;
    let opened = null;
    const paint = () => {
        const row = opened;
        el.innerHTML = heading({ title: row ? row.title : '最近发出的请求', ...(row ? { backAction: 'back' } : { back: ui.backTo?.('settings') ?? 'settings' }), mode: ctx.theme.mode })
            + `<div class="lv-scroll lv-sent">${row ? detailPage(row)
                : '<p class="lv-note">仅开启开发者模式后记录最近 12 次，关闭或刷新即清空，不进存档。认证信息会隐藏，图片仅显示占位符。正文注入记录取酒馆提示词完成事件，只代表该观察点，不代表最终网络请求或模型回复。</p>' + listPage(data.requestLog.list())}</div>`
            + (row ? `<footer class="lv-brick-tools">${btn('copy', '复制全文', 'lv-smallprimary')}</footer>` : '');
    };
    wire(el, {
        open: id => { opened = data.requestLog.get(id); paint(); },
        back: () => { opened = null; paint(); },
        copy: async () => {
            try { await el.ownerDocument.defaultView.navigator.clipboard.writeText(wholeText(opened)); ui.toast('已复制'); }
            catch { ui.toast('复制不了，请展开后手动选取'); }
        },
    });
    // 看详情时不重画，免得正读着就收起来。
    ui.onRefresh(() => {
        if (data.getSettings().developerMode !== true) { opened = null; ui.navigate('settings/developer'); }
        else if (!opened) paint();
    });
    paint();
}
