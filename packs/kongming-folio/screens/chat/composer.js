import { shownName } from '../../../../src/apps/kit.js';
import { createChatFlow } from '../../../../src/apps/chat-flow.js';
import { btn, esc, go, icon } from '../../parts.js';
import { saveCallMe } from '../identity.js';
import { wallBar } from '../chat-tools.js';
import { mailTools, openDepart } from '../mail.js';
import { openCardCleanSheet } from '../profile-deck.js';
import { inStay, openStayForm } from '../stay.js';
import { watchGroup } from '../groups.js';
import { run, showError, wire } from '../shared.js';
import { openRichForm, openStickerPicker, panel } from './compose-tools.js';

function noteHTML({ locked, batching }, v) {
    if (!v.enabled) return `<div class="lv-note lv-chatnote">蓝图 Live 已关闭 · 已保存的纪事仍可读。${go('settings', '打开设置', 'lv-link')}</div>`;
    const f = v.floor;
    let floorBar = '';
    if (f?.historical) floorBar = `<div class="lv-note lv-chatnote lv-floornote" role="status"><span>正在回看${esc(f.label)} · 手机只读，要发消息请回到最新楼</span>${btn('floor-latest', '回到最新楼', 'lv-link')}</div>`;
    else if (f?.readOnly) floorBar = `<div class="lv-note lv-chatnote lv-floornote" role="status">${esc(f.note)}</div>`;
    else if (f?.generating) floorBar = '<div class="lv-note lv-chatnote lv-floornote" role="status">正文生成中 · 现在发的消息先存为草稿，本层写完后自动发出</div>';
    else if (f?.round) {
        const r = f.round, i = r.replyIds.indexOf(r.selectedReplyId);
        const step = (act, text, title, off) => btn(act, text, 'lv-link', title).replace('<button ', off ? '<button disabled ' : '<button ');
        const pager = r.replyIds.length > 1 ? step('floor-prev', '‹', '上一组回复', i <= 0) + `<small>${i + 1} / ${r.replyIds.length}</small>` + step('floor-next', '›', '下一组回复', i < 0 || i + 1 >= r.replyIds.length) : '';
        floorBar = `<div class="lv-chatnote lv-floorround" role="group" aria-label="本楼最后一轮手机回复">${pager}${btn('floor-regen', icon('refresh', 14) + '整轮重生成', 'lv-link')}</div>`;
    }
    return floorBar + (v.draftCount && !locked()
        ? `<div class="lv-delivery lv-chatnote lv-draftbar" role="status"><span>待发送 ${v.draftCount} 条${batching() ? ' · 点发送一起发出' : ''}</span>${btn('commit', '立即发送', 'lv-link')}</div>`
        : '');
}

export function composeHTML(page, v0, body0) {
    const { ctx, id } = page;
    return `<div data-region="body" style="display:contents">${body0}</div><div class="lv-composewrap" data-region="compose"><div data-bond-bar></div><div data-region="note">${noteHTML(page, v0)}</div><div data-region="quote"></div><div data-region="feed-post"></div><div data-region="select"></div><div class="lv-plus-panel" hidden>${panel}</div><form class="lv-compose" data-form="message"><button type="button" class="lv-btn lv-plus" data-act="plus" aria-expanded="false" aria-label="更多消息" ${v0.canSend ? '' : 'disabled'}>${icon('add', 20)}</button><button type="button" class="lv-btn lv-stickerkey" data-act="stickers" aria-label="表情" ${v0.canSend ? '' : 'disabled'}>${icon('smile', 20)}</button><input name="text" aria-label="消息内容" placeholder="写消息…" maxlength="1000" autocomplete="off" ${v0.canSend ? '' : 'disabled'}><button type="button" class="lv-send" data-act="commit" aria-label="发送消息" ${v0.canCommit ? '' : 'disabled'}>${icon('send', 20)}<i class="lv-sendbadge" data-send-badge ${v0.draftCount ? '' : 'hidden'}>${v0.draftCount || ''}</i></button></form><div data-region="wall">${id === 'brain' ? wallBar(ctx, body0.includes('lv-brain-welcome')) : ''}</div></div>`;
}

export function mountComposer(page, v0, attachment) {
    const { el, ui, data, life, locked, select, scrollDown } = page;
    const noteEl = el.querySelector('[data-region=note]');
    const input = el.querySelector('.lv-compose input');
    attachment.mount();
    const quoteEl = el.querySelector('[data-region=quote]');
    const toolsEl = el.querySelector('.lv-plus-panel');
    // 「拍一拍」是一条消息，哪里都有；对方忙着时叫人的「戳一戳」在忙线条上，是另一回事。
    if (v0.floor) toolsEl?.toggleAttribute?.('data-floor', true);
    if (life && v0.contact?.kind === 'group' && toolsEl) toolsEl.innerHTML = panel + btn('watch', icon('group', 23) + '看他们聊', 'lv-tool');
    if (life && data.mail && v0.contact && v0.contact.kind !== 'group' && !v0.contact.isFarmer && toolsEl) toolsEl.innerHTML = panel + mailTools();
    if (life && data.stay && v0.contact && v0.contact.kind !== 'group' && !v0.contact.isFarmer) {
        toolsEl?.insertAdjacentHTML?.('beforeend', btn('stay', icon('stay', 23) + '一起待着', 'lv-tool'));
    }
    if (v0.contact) toolsEl?.insertAdjacentHTML?.('beforeend', btn('pat', icon('hand', 23) + '拍一拍', 'lv-tool'));
    // 提示条停在输入区之上，不压住「整轮重生成」那行。
    const compose = el.querySelector('.lv-composewrap');
    const rootStyle = el.closest?.('#bp-live-root')?.style;
    const liftToast = () => rootStyle?.setProperty('--lv-toast-lift', `${compose.offsetHeight + 28}px`);
    const Observer = el.ownerDocument?.defaultView?.ResizeObserver;
    if (rootStyle && compose && Observer) {
        const observer = new Observer(liftToast);
        observer.observe(compose);
        ui.onLeave(() => { observer.disconnect(); rootStyle.removeProperty('--lv-toast-lift'); });
    }
    const plus = el.querySelector('.lv-plus');
    const toggle = open => {
        const thread = el.querySelector('.lv-thread');
        const nearEnd = thread && thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
        toolsEl.hidden = !open;
        plus.setAttribute?.('aria-expanded', String(open));
        if (nearEnd) scrollDown();
    };
    const dismiss = e => {
        if (!toolsEl.hidden && !e.target.closest?.('.lv-plus,.lv-tool')) toggle(false);
    };
    el.addEventListener?.('click', dismiss, true);
    ui.onLeave(() => el.removeEventListener?.('click', dismiss, true));
    const stickerKey = el.querySelector('.lv-stickerkey');
    const sendBtn = el.querySelector('.lv-send');
    const sendBadge = el.querySelector('[data-send-badge]');
    let shown = v0; // 打字只影响发送键，用上次画的那份就够，不必每个字都重建整页视图
    const syncSendBtn = (v = shown) => {
        shown = v;
        const disabled = !v.canSend || locked();
        plus.disabled = input.disabled = disabled;
        if (stickerKey) stickerKey.disabled = disabled;
        if (disabled) toggle(false);
        sendBtn.disabled = disabled || (v.draftCount === 0 && !input.value.trim());
        if (sendBadge) {
            sendBadge.textContent = v.draftCount ? String(v.draftCount) : '';
            sendBadge.hidden = !v.draftCount;
        }
    };
    if (locked()) syncSendBtn(v0);
    select.paint();
    return {
        compose, input, toolsEl, toggle, syncSendBtn,
        refreshNote(v) { noteEl.innerHTML = noteHTML(page, v); },
        refreshQuoteAndSend(v) {
            if (quoteEl) quoteEl.innerHTML = v.quote
                ? '<div class="lv-composequote"><div class="lv-messagequote">' + (v.quoteFrom ? `<b>${esc(v.quoteFrom)}</b>` : '') + `<span>${esc(v.quote)}</span></div>` + btn('clear-quote', icon('close', 16), 'lv-iconbtn', '不引用了') + '</div>' : '';
            syncSendBtn(v);
        },
    };
}

export function createComposerFlow({ ctx, ui, data, ctl, id, refreshBody }, { input, syncSendBtn }) {
    return createChatFlow({ data, ctl, contactId: id, input: {
        get text() { return input.value; },
        set text(value) { input.value = value; },
        alive: () => input.isConnected,
        focus: () => input.focus(),
    }, ui: {
        changed: () => syncSendBtn(ctl.view()),
        error: error => showError(ctx, error),
        // 第一次发、设定又很长：问一句要不要先整理
        askClean: ({ tokens, kind, stillHere }) => ui.sheet(
            '<h2>先整理设定</h2>'
            + '<p class="lv-note">' + (kind === 'world' ? '这张卡以世界设定为主，整理后才能开始聊天。' : '这次预计需要 ' + esc(String(tokens)) + ' token，请先整理。') + '写好的话都还在。</p>'
            + '<div class="lv-sheetactions">' + btn('close', '返回', 'lv-link') + btn('pick-clean', '先整理', 'lv-primary') + '</div>',
            { ariaLabel: '首次发送提示', wire: (sheet, close) => wire(sheet, {
                'pick-clean': () => {
                    close();
                    if (!stillHere()) return;
                    openCardCleanSheet(ctx, id, { firstRun: true, onCancel: () => ui.closeSheet(), onDone: () => {
                        ui.closeSheet();
                        refreshBody();
                        ui.toast('设定整理好了，可以发了');
                    } });
                },
            }) },
        ),
    } });
}

export function composerHandlers(page, { toggle, toolsEl, input }, clearPost) {
    const { ctx, data, ui, ctl, id, batching, flow, refreshBody } = page;
    return {
        watch: async (_, button) => { toggle(false); button.disabled = true; await watchGroup(ctx, id); if (button.isConnected) button.disabled = false; },
        'clear-post': clearPost,
        'clear-quote': () => ctl.act('setQuote', ''),
        commit: () => flow.send(input.value),
        rmdraft: draftId => run(ctx, ctl.act('removeDraft', draftId)),
        poke: async () => {
            const r = await run(ctx, ctl.act('poke'));
            if (r?.ok !== false) ui.toast('已戳了戳对方');
        },
        plus: () => toggle(toolsEl.hidden),
        stickers: () => { toggle(false); openStickerPicker(page); },
        rich: kind => {
            toggle(false);
            openRichForm({ ...ctx, data: flow.richData() }, id, kind, false, batching());
        },
        'mail-write': () => ui.navigate('mail/write/' + id),
        'mail-trip': () => { toggle(false); return openDepart(ctx, id, refreshBody); },
        pat: async () => {
            toggle(false);
            const c = ctl.view().contact;
            const send = async (target, targetId) => {
                const from = flow.place();
                if ((await run(ctx, ctl.act('queueSticker', { kind: 'poke', ...(target && { target, targetId }) })))?.ok !== false) await flow.sendQueued(from);
            };
            if (c.kind !== 'group') return send('');
            const members = c.participantIds.map(member => data.getContact(member)).filter(Boolean);
            ui.sheet('<h2>拍一拍谁？</h2><div class="lv-options">' + members.map((m, i) => btn('pat-member:' + i, esc(shownName(m)), 'lv-paperbtn')).join('') + '</div>' + btn('close', '取消', 'lv-link'), {
                ariaLabel: '选择群成员',
                wire: (sheet, close) => wire(sheet, { 'pat-member': i => { close(); return send(members[Number(i)].name, members[Number(i)].id); } }),
            });
        },
        stay: () => (toggle(false), inStay(data, id) ? ui.navigate(`chat/${id}/stay`) : openStayForm(ctx, id)),
    };
}

export function composerEvents({ ctx, ui, data, ctl, batching, locked, flow, refreshBody }, { input, syncSendBtn }) {
    return {
        input: e => { if (e.target === input) { ctl.act('setDraft', input.value); syncSendBtn(); } },
        submit: async e => {
            if (e.target.dataset.form === 'callme') {
                const name = e.target.elements.callMe.value.trim();
                if (!name) return ui.toast('先写个称呼');
                try { await saveCallMe(data, name); refreshBody(); ui.toast('记住了，' + name); }
                catch (error) { showError(ctx, error); }
                return;
            }
            if (locked()) return;
            const text = input.value;
            if (!text.trim()) return;
            if (!batching()) { await flow.send(text); return; }
            input.value = '';
            const r = await ctl.act('queue', text);
            if (!r.ok) { input.value = text; showError(ctx, r.error); }
            syncSendBtn(ctl.view());
            input.focus();
        },
    };
}
