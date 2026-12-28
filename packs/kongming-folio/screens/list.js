import { writableChat } from '../../../src/apps/contacts-view.js';
import { onLongPress } from '../../../src/ui/long-press.js';
import { showError } from './shared.js';
import { activeMeetRow, resumeActiveMeet } from './active-meet.js';
// 空明手札 · 消息列表：搜索、置顶与会话分组、未读数、待发送草稿预览、线下模式中与纯手机 / 跨卡来源标签。
import { realNameLine } from '../../../src/apps/kit.js';
import { buildListView } from '../../../src/apps/list-view.js';
import { btn, empty, esc, go, heading, icon } from '../parts.js';
import { brainEntry } from './brain.js';
import { faceOf } from './groups.js';
import { eavesdropEntry } from './eavesdrop.js';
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
    const row = r => `<div class="lv-listline${r.contact.pinned ? ' lv-pinned' : ''}" data-thread="${esc(r.contact.id)}">
        ${btn('go:chat/' + r.contact.id + (r.contact.kind === 'group' ? '/info' : '/profile'),faceOf(data,r.contact),'lv-listface',r.name + '的资料')}
        ${btn(`go:chat/${r.contact.id}`, `<span class="lv-rowtext"><b>${esc(r.name)}${originChip(r)}</b>${realNameLine(r.contact) ? `<small class="lv-realname">${esc(realNameLine(r.contact))}</small>` : ''}<small>${r.meeting ? '<span class="lv-chip">线下模式中</span> ' : ''}${previewHTML(r)}</small></span><span class="lv-rowtail"><time>${esc(r.time)}</time>${r.unread ? `<i class="lv-count">${r.unread}</i>` : ''}</span>`, 'lv-entry')}</div>`;
    const rows = () => activeMeetRow(ctx) + conversations();
    const conversations = () => {
        const brain = brainEntry(ctx, filter) + eavesdropEntry(ctx, filter);
        const v = buildListView(data, filter);
        if (!v.rows.length) return brain || empty({ title: filter ? '没有匹配的来信' : '信箱还空着', desc: filter ? '换一个名字或关键词。' : '先在通讯录加一位朋友，再说句话。', actionHTML: filter ? '' : go('contacts', '打开通讯录', 'lv-paperbtn') });
        return brain + (v.pinned.length ? `<h2 class="lv-section-label">置顶</h2>${v.pinned.map(row).join('')}` : '') + (v.recent.length ? `<h2 class="lv-section-label">会话</h2>${v.recent.map(row).join('')}` : '');
    };
    el.innerHTML = `${heading({ title: '消息', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll"><label class="lv-search">${icon('search', 17)}<input type="search" data-search aria-label="搜索消息" placeholder="搜索会话或消息"></label>${offNote(ctx)}<section data-results>${rows()}</section></div>${socialNav('list', unreadOf(ctx))}`;
    wire(el, { 'resume-meet': () => resumeActiveMeet(ctx), brain: who => openBrain(ctx, 'list', who || 'brain') }, { input: e => { if (e.target.matches('[data-search]')) { filter = e.target.value; el.querySelector('[data-results]').innerHTML = rows(); } } });
    const ready = () => writableChat(data);
    const menu = id => {
        if (!ready()) return false;
        const c = data.getContact(id), floor = data.floor?.status();
        const run = async action => {
            if (!ready()) return ui.closeSheet();
            try {
                await action();
                ui.closeSheet();
                el.querySelector('[data-results]').innerHTML = rows();
            } catch (error) { showError(ctx, error); }
        };
        ui.sheet(`<div class="lv-morelist">
            ${btn('pin',c.pinned ? '取消置顶' : '置顶','lv-paperbtn')}
            ${btn('read','标为已读','lv-paperbtn')}
            ${data.chatEdit?.available(id) ? btn('erase','删除聊天','lv-paperbtn lv-life-danger') : ''}</div>`, {
            ariaLabel: '聊天操作', wire: box => wire(box,{
                pin: () => run(() => data.setPinned(id,!c.pinned,floor)),
                read: () => run(() => data.markThreadRead(id)),
                erase: () => ui.sheet(`<h2>删除聊天？</h2><p>当前聊天的消息、归档记录和待发送的草稿都会删掉，无法恢复。联系人、其他分支、日记和约定都会保留。</p>
                    <div class="lv-sheetactions">${btn('close','取消','lv-paperbtn')}${btn('confirm','删除聊天','lv-primary lv-life-danger')}</div>`, {
                    ariaLabel:'删除聊天', wire: sheet => wire(sheet,{ confirm: () => run(() => data.chatEdit.clearHistory(id,{ confirm:true })) }),
                }),
            }),
        });
        return true;
    };
    ui.onLeave(onLongPress(el,{ target: e => e.target.closest?.('[data-thread]')?.dataset.thread, ready, open:menu }));
    ui.onRefresh(() => {
        el.querySelector('.lv-folionav').outerHTML = socialNav('list', unreadOf(ctx));
        el.querySelector('[data-results]').innerHTML = rows();
    });
}
