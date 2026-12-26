// 空明手札 · 消息列表：搜索、置顶与会话分组、未读数、待发送草稿预览、线下模式中与纯手机 / 跨卡来源标签。
import { buildListView } from '../../../src/apps/list-view.js';
import { btn, empty, esc, go, heading, icon } from '../parts.js';
import { brainEntry } from './brain.js';
import { faceOf } from './groups.js';
import { offNote, openBrain, socialNav, unreadOf, wire } from './shared.js';

export function list(el, ctx) {
    const { data, ui } = ctx;
    let filter = '';
    const originChip = r => (r.phoneOnly
        ? '<span class="lv-chip lv-chip-phone">纯手机</span>'
        : (!r.inCurrentChat && r.homeChatLabel ? `<span class="lv-chip">来自 ${esc(r.homeChatLabel)}</span>` : ''));
    const previewHTML = r => (r.draftCount > 0
        ? `<em class="lv-drafttag">[待发送${r.draftCount > 1 ? `·${r.draftCount}` : ''}]</em>${esc(r.draftPreview)}`
        : esc(r.lastText || '暂无消息'));
    const row = r => `${btn(`go:chat/${r.contact.id}`, `${faceOf(data, r.contact)}<span class="lv-rowtext"><b>${esc(r.name)}${originChip(r)}</b><small>${r.meeting ? '<span class="lv-chip">线下模式中</span> ' : ''}${previewHTML(r)}</small></span><span class="lv-rowtail"><time>${esc(r.time)}</time>${r.unread ? `<i class="lv-count">${r.unread}</i>` : ''}</span>`, 'lv-entry')}`;
    const rows = () => {
        const v = buildListView(data, filter);
        if (!v.rows.length) return empty({ title: filter ? '没有匹配的来信' : brain ? '这段人生还没有会话' : '信箱还空着', desc: filter ? '换一个名字或关键词。' : '先在通讯录加一位朋友，再说句话。', actionHTML: filter ? '' : go('contacts', '打开通讯录', 'lv-paperbtn') });
        return (v.pinned.length ? `<h2 class="lv-section-label">置顶</h2>${v.pinned.map(row).join('')}` : '') + (v.recent.length ? `<h2 class="lv-section-label">会话</h2>${v.recent.map(row).join('')}` : '');
    };
    const brain = data.context.get().type === 'life' && data.brain ? brainEntry(ctx) : '';
    el.innerHTML = `${heading({ title: '消息', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll"><label class="lv-search">${icon('search', 17)}<input type="search" data-search aria-label="搜索消息" placeholder="搜索会话或消息"></label>${offNote(ctx)}${brain}<section data-results>${rows()}</section></div>${socialNav('list', unreadOf(ctx))}`;
    wire(el, { brain: () => openBrain(ctx, 'list') }, { input: e => { if (e.target.matches('[data-search]')) { filter = e.target.value; el.querySelector('[data-results]').innerHTML = rows(); } } });
    ui.onRefresh(() => {
        const pinned = el.querySelector('.lv-brain-entry');
        if (brain && pinned) pinned.outerHTML = brainEntry(ctx);
        el.querySelector('[data-results]').innerHTML = rows();
    });
}
