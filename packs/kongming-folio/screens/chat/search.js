import { chatHistory, searchChat } from '../../../../src/apps/chat-search.js';
import { shownName } from '../../../../src/apps/kit.js';
import { btn, esc, heading, icon, portrait } from '../../parts.js';
import { wire } from '../shared.js';

export function chatSearch({ el, ctx, id, ui, data }, choose) {
    const path = 'chat/' + id;
    const kinds = { image:'图片', sticker:'表情', money:'转账红包', link:'链接', date:'按日期' };
    let active = true, kind = '', hits = [], history;
    ui.onLeave(() => { active = false; });
    el.innerHTML = heading({ back: ui.contactBack?.(path) || path, title:'查找聊天内容', right:'' })
        + `<div class="lv-folio lv-scroll lv-contactpage">
        <label class="lv-search">${icon('search',17)}<input type="search" placeholder="搜索聊天内容" aria-label="搜索聊天内容"></label>
        <div class="lv-findtypes">${Object.entries(kinds).map(([key,title]) => btn('kind:' + key,title,'lv-paperbtn')).join('')}</div>
        <input hidden type="date" aria-label="按日期"><div data-hits></div></div>`;
    const input = el.querySelector('[type=search]'), date = el.querySelector('[type=date]');
    const box = el.querySelector('[data-hits]');
    const render = () => {
        if (!active) return;
        const query = input.value.trim();
        date.hidden = kind !== 'date';
        for (const b of el.querySelectorAll('.lv-findtypes button')) b.setAttribute('aria-pressed',String(b.dataset.act === 'kind:' + kind));
        if (!query && !kind) { box.innerHTML = ''; return; }
        if (!history) {
            box.innerHTML = '<p class="lv-note">正在翻聊天记录…</p>';
            history = chatHistory(data,id,() => active);
            history.then(result => { history = result; render(); });
            return;
        }
        if (!history.rows) return;
        hits = searchChat(history.rows, query, date.hidden ? kind : '', date.hidden ? '' : date.value);
        box.innerHTML = (history.missing ? '<p class="lv-note">部分旧记录暂时打不开</p>' : '') + (hits.map(({msg,text,index,day},i) => {
            const mine = msg.from === 'me', c = mine ? { name:data.getContact(id)?.kind === 'group' && data.getUserProfile?.()?.netName || '我' } : data.getContact(msg.from) || data.getContact(id);
            const avatar = mine ? data.getUserProfile?.()?.avatar : data.getContactAvatar?.(c.id);
            const line = esc(text.slice(Math.max(0,index-18),index)) + '<mark>' + esc(text.slice(index,index+query.length)) + '</mark>' + esc(text.slice(index+query.length,index+query.length+100));
            return btn('hit:' + i, portrait(c,'',avatar) + `<span class="lv-rowtext"><b>${esc(shownName(c))}</b><small>${line}</small></span><time>${esc(msg.displayTime || day)}</time>`, 'lv-entry');
        }).join('') || '<p class="lv-note">没找到相关消息</p>');
    };
    wire(el, {
        kind: value => { kind = kind === value ? '' : value; render(); if (!date.hidden) date.focus(); },
        hit: i => choose(hits[i].msg.id,history.shards),
    }, { input:render });
    input.focus();
}
