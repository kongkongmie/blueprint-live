import { onLongPress } from '../../../../src/ui/long-press.js';
import { btn, esc, icon } from '../../parts.js';
import { branchFrom } from '../chat-tools.js';
import { openRound, roundEntry } from '../round.js';
import { chooseSave } from '../saves.js';
import { openExperience } from '../experiences.js';
import { openStayForm, openStayRecord } from '../stay.js';
import { openCallRecord } from '../call.js';
import { openShare } from '../share-card/index.js';
import { openShareReaderSheet } from '../share-reader.js';
import { normalizeSharePayload } from '../../../../src/ui/message-parts.js';
import { openArticle } from '../link-reader/index.js';
import { run, showError, wire } from '../shared.js';
import { openStoryRecord } from './story-record.js';

export function createRetractionObserver({ el, ui, ctl }) {
    const doc = el.ownerDocument;
    const win = doc?.defaultView;
    let visibilityFrame = 0;
    const observed = new Set();

    function observeRetractions() {
        if (visibilityFrame || !win?.requestAnimationFrame) return;
        const bubbles = [...el.querySelectorAll('[data-retracting]')].filter(node => !observed.has(node.dataset.msg));
        if (!bubbles.length) return;
        visibilityFrame = win.requestAnimationFrame(() => {
            visibilityFrame = 0;
            if (!doc.hidden && doc.hasFocus() && ui.canShowSheet?.()) for (const node of bubbles) {
                if (!node.isConnected) continue;
                const bubble = node.querySelector('.lv-bubble');
                const rect = bubble.getBoundingClientRect();
                const thread = node.closest('.lv-thread').getBoundingClientRect();
                const x = (rect.left + rect.right) / 2;
                const top = Math.max(0, rect.top, thread.top);
                const bottom = Math.min(win.innerHeight, rect.bottom, thread.bottom);
                if (bottom > top && bubble.contains(doc.elementFromPoint(x, (top + bottom) / 2))) {
                    if (ctl.act('seeRetraction', node.dataset.msg)) observed.add(node.dataset.msg);
                }
            }
            observeRetractions();
        });
    }
    return { observeRetractions, cancel: () => win?.cancelAnimationFrame?.(visibilityFrame) };
}

export function bindMessageActions(page, { input, syncSendBtn }) {
    const { el, ctx, data, ui, id, ctl, select, locked, life, bodyEl, editable, refreshBody } = page;
    const showRound = msgId => openRound(ctx, id, msgId, { editable: !locked(), onChange: () => refreshBody() });
    const openMessageMenu = msgId => {
        if (ui.canShowSheet?.() === false) return false;
        const actions = ctl.act('menu', msgId);
        const pick = select.canPick(msgId);
        const card = pick && data.getMessages(id).some(message => message.id === msgId && message.capsule?.candidates);
        const round = data.getSettings().developerMode === true ? data.rounds?.of(id, msgId) : null;
        const share = select.canShare(msgId);
        if (!actions.quote && !actions.retract && !actions.record && !pick && !round && !share) return false;
        ui.sheet('<h2>消息操作</h2>' + roundEntry(round) + '<div class="lv-message-actions">'
            + (actions.quote ? btn('quote-message', '引用', 'lv-paperbtn') : '')
            + (share ? btn('share-message', '分享', 'lv-paperbtn lv-sc-open') : '')
            + (actions.retract ? btn('retract-message', '撤回', 'lv-paperbtn') : '')
            + (actions.record ? btn('record-message', '记入剧情', 'lv-paperbtn') : '')
            + (card ? btn('delete-card', '删除画卡', 'lv-paperbtn') : '')
            + (pick ? btn('pick-messages', '多选', 'lv-paperbtn') : '')
            + (pick && editable() ? btn('branch-message', '从这里分支', 'lv-paperbtn') : '')
            + btn('close', '取消', 'lv-link') + '</div>', {
            ariaLabel: '消息操作',
            wire: (sheet, close) => wire(sheet, {
                'open-round': () => showRound(msgId),
                'quote-message': () => { close(); ctl.act('setQuote', msgId); input.focus(); },
                'share-message': () => { close(); openShare(el,ctx,'chat',id,new Set([msgId])); },
                'retract-message': () => { close(); return run(ctx, ctl.act('retract', msgId)); },
                'record-message': () => { close(); openStoryRecord(ctx, ctl, msgId); },
                'delete-card': () => { close(); return select.deletePicked([msgId]); },
                'pick-messages': () => { close(); select.enter(msgId); },
                'branch-message': () => { close(); return branchFrom(ctx, id, msgId); },
            }),
        });
        return true;
    };
    ui.onLeave(onLongPress(el, {
        target: event => locked() || select.active() || event.target.closest?.('.lv-inner-voice, [data-act^="person:"]') ? null : event.target.closest?.('[data-msg]')?.dataset.msg,
        ready: msgId => Object.values(ctl.act('menu', msgId)).some(Boolean) || select.canPick(msgId) || (data.getSettings().developerMode === true && !!data.rounds?.of(id, msgId)) || select.canShare(msgId),
        open: openMessageMenu,
    }));

    return {
        round: showRound,
        reedit: msgId => {
            const text = ctl.act('retractionText', msgId);
            if (!text || input.disabled) return;
            if (input.value.trim()) input.value += ' ' + text;
            else input.value = text;
            ctl.act('setDraft', input.value);
            syncSendBtn(ctl.view());
            input.focus();
        },
        'review-retraction': msgId => {
            const text = ctl.act('retractionText', msgId);
            if (text) ui.sheet('<h2>TA 撤回的消息</h2><p class="lv-retraction-text">' + esc(text) + '</p>'
                + btn('close', '完成', 'lv-primary'), { ariaLabel: 'TA 撤回的消息' });
        },
        jump: msgId => {
            const target = Array.from(bodyEl.querySelectorAll('[data-msg]')).find(node => node.dataset.msg === msgId);
            if (!target) return ui.toast('那条在更早的记录里');
            target.scrollIntoView({ block: 'center', behavior: 'smooth' });
            target.classList.remove('lv-found');
            void target.offsetWidth;
            target.classList.add('lv-found');
        },
        'open-mail': letterId => ui.navigate('mail/' + letterId),
        'open-diary': () => ui.navigate('diary/' + id),
        'open-payment': msgId => {
            const v = ctl.view();
            const target = v.items.find(it => it.msg?.id === msgId)?.msg;
            if (!target || target.from === 'me' || !['redpacket', 'transfer'].includes(target.kind)) return;
            const pending = target.status == null || target.status === 'pending';
            const canSettle = v.enabled && !target.archived && (!v.floor || (!v.floor.generating && !v.floor.readOnly && !v.floor.historical)) && !locked();
            const result = pending ? '待处理' : target.status === 'returned' ? '已退回' : '已收下';
            const title = target.kind === 'redpacket' ? '红包' : '转账';
            const actions = pending && canSettle ? btn('payment:accept', '收下', 'lv-primary') + btn('payment:return', '退回', 'lv-paperbtn') : '';
            ui.sheet(`<div class="lv-payslip">${icon(target.kind, 30)}<h2>${title}</h2><strong>${target.amount ? `¥ ${esc(target.amount)}` : '没写金额'}</strong>${target.note ? `<p>${esc(target.note)}</p>` : ''}${pending ? '' : `<small>${result}</small>`}</div><div class="lv-sheetactions">${actions}${btn('close', '关闭', 'lv-paperbtn')}</div>`, {
                ariaLabel: title + '详情', wire: (sheet, close) => wire(sheet, {
                    payment: async (action, button) => {
                        button.disabled = true;
                        const done = await run(ctx, ctl.act('settle', msgId, action));
                        if (done?.ok) close(); else button.disabled = false;
                    },
                }),
            });
        },
        visit: msgId => {
            const target = ctl.view().items.find(it => it.msg?.id === msgId)?.msg;
            const shared = target?.share && normalizeSharePayload(target);
            openArticle(ctx, shared ? { ...shared.preview, url: shared.url, cover: shared.preview.thumb } : target?.linkCard ? { ...target, ...target.linkCard } : target);
        },
        retry: msgId => run(ctx, ctl.act('retry', msgId)),
        'retry-vision': async (msgId, button) => {
            button.disabled = true;
            try {
                const ok = await data.retryVision(id, msgId);
                ui.toast(ok ? '已转述，后续回信可以读到' : '识图失败，图片描述仍保留');
            } catch (e) { showError(ctx, e); }
            finally { button.disabled = false; }
        },
        'open-share': msgId => {
            const target = ctl.view().items.find(it => it.type === 'msg' && it.msg.id === msgId)?.msg;
            if (target) openShareReaderSheet(ctx, target);
        },
        person: member => ctx.ui.navigate('chat/' + member + '/profile'),
        experience: key => {
            const found = page.experiences[Number(key)];
            if (!found) return;
            const top = el.querySelector('.lv-thread')?.scrollTop ?? 0;
            openExperience(ctx, found, { back: () => {
                ui.closeSheet();
                const thread = el.querySelector('.lv-thread');
                if (thread) thread.scrollTop = top;
            } });
        },
        'floor-latest': () => ctl.act('floorLatest'),
        'floor-prev': async () => { const r = ctl.view().floor?.round; if (r) await run(ctx, ctl.act('floorRound', 'select', r.replyIds[r.replyIds.indexOf(r.selectedReplyId) - 1])); },
        'floor-next': async () => { const r = ctl.view().floor?.round; if (r) await run(ctx, ctl.act('floorRound', 'select', r.replyIds[r.replyIds.indexOf(r.selectedReplyId) + 1])); },
        'floor-regen': async () => { await run(ctx, ctl.act('floorRound', 'regen')); },
        'choose-save': () => chooseSave(ctx, id, refreshBody),
        'dismiss-save': async chatId => {
            try { await data.dismissSaveImport(id, chatId); refreshBody(); }
            catch (err) { showError(ctx, err); }
        },
        'stay-back': () => ui.navigate(`chat/${id}/stay`),
        'stay-record': msgId => {
            const msg = ctl.view().items.find(it => it.msg?.id === msgId)?.msg;
            if (msg) openStayRecord(ctx, msg, ctl.view().enabled && !locked() ? () => openStayForm(ctx, id) : null);
        },
        'call-record': msgId => {
            const msg = ctl.view().items.find(it => it.msg?.id === msgId)?.msg;
            if (msg) openCallRecord(ctx, id, msg, ctl.view().enabled && !locked());
        },
    };
}
