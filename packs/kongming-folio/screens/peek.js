// 查手机：一部完整的「TA 的手机」。桌面、各个 App 和锁屏在 peek/ 里，这里管打开、翻页和请求。
import { shownName } from '../../../src/apps/kit.js';
import { feedLabel } from '../../../src/apps/feed-view.js';
import { btn, esc, icon, portrait } from '../parts.js';
import { openClipRecord } from './chat/story-record.js';
import { desktop, deviceStyle, lockScreen, status } from './peek/desktop.js';
import { itemDialog, lineForm, remarkForm } from './peek/dialog.js';
import { appPage, bookTabs, minePage, mineTitle, threadPage, weiboPage } from './peek/pages.js';
import { formatClockDisplay, showError, wire } from './shared.js';

export const peekEntry = btn('peek', `${icon('phone', 19)}查看 TA 的手机${icon('right', 15)}`, 'lv-peek-entry');
const UP = { mine: 'messages', thread: 'messages', hidden: 'album', alt: 'weibo' };

export function openPeek(ctx, id, onBack = ctx.ui.closeSheet) {
    const { data, ui } = ctx, { peek, draw } = data;
    if (!ctx.isEnabled()) return ui.toast('蓝图 Live 已关闭');
    const owner = data.getContact(id).name; // 模型写回来的署名按本名认
    const shown = () => shownName(data.getContact(id)) || owner;
    const el = ui.sheet('', { ariaLabel: 'TA 的手机' });
    if (!el) return;
    el.classList.add('lv-peek');
    let phone = peek.get(id), page = 'lock', secret = false, ref = '', pick = '', dialog = '', busy = '', error = '', turn = 0;
    const device = deviceStyle(id);
    el.style.cssText += ';' + device.style;
    let queued = false, fresh = false, startY, zoom = '';
    const scope = data.scope();
    const leave = () => { scope.dispose(); if (el.isConnected) onBack(); };
    const dismiss = () => { scope.dispose(); if (el.isConnected) ui.closeSheet(); };
    scope.on('enabled:changed', dismiss);
    scope.on('chat:switched', dismiss);
    // 换了楼层或候选，这部手机不再是刚才那部。
    scope.on('floor:changed', () => {
        if (busy || !phone) return;
        const next = peek.get(id);
        if (next?.at !== phone.at || next?.readOnly !== phone.readOnly) dismiss();
    });
    scope.on('draw:changed', () => { if (!busy) paint(); });
    ui.onLeave(scope.dispose);

    const app = () => phone?.apps.find(item => item.key === page);
    const rowOf = key => Object.values(phone.pages).flatMap(p => p.rows).flatMap(row => [row, ...(row.lines ?? [])]).find(row => row.id === key);
    const clock = () => formatClockDisplay(ui.clockState(), ui.storyNow());
    const waiting = text => `<div class="lv-peek-wait" role="status"><span aria-hidden="true"></span><p>${text}</p></div>`;
    const failed = () => `<div class="lv-peek-failed" role="alert"><p>${esc(error)}</p>${btn('retry', '再试一次', 'lv-paperbtn')}</div>`;

    function screen() {
        const options = { clock: clock(), draw, busy, error, queued, seed: device.seed, weibo: feedLabel(data, 'weibo') };
        if (page === 'lock') return lockScreen(phone, options);
        if (page === 'home') return desktop(phone, options);
        const thread = page === 'thread' ? rowOf(ref) : null;
        const { title, note = '' } = page === 'mine' ? mineTitle(phone) : { title: thread?.name ?? { hidden: '隐藏相册', weibo: feedLabel(data, 'weibo'), alt: '@' + (data.feed.alts.of(id)?.handle ?? '小号') }[page] ?? app()?.name };
        const view = page === 'mine' ? minePage(phone, { contact: data.getContact(id), userAvatar: data.getUserProfile?.()?.avatar, contactAvatar: data.getContactAvatar?.(id), resolveSticker: data.resolveSticker, draw }) : { foot: '', body: error ? failed() : busy ? waiting(`正在打开${esc(title)}`)
            : thread ? threadPage(thread, owner, shown(), portrait(data.getContact(id), '', data.getContactAvatar?.(id))) : page === 'weibo' || page === 'alt' ? weiboPage(data.feed, id, owner, page === 'alt')
                : appPage(phone, page === 'hidden' ? phone.apps.find(item => item.key === 'album') : app(), { draw, userFace: portrait('me', '', data.getUserProfile?.()?.avatar), hidden: page === 'hidden', secret }) };
        const books = page === 'notes' && phone.secret && phone.pages.notes && !busy && !error ? bookTabs(secret) : '';
        const editable = page === 'mine' && !phone.readOnly;
        const heading = editable ? btn('ask-remark', esc(title) + icon('pen', 13), 'lv-peek-title', '改备注') : esc(title);
        const draft = editable && phone.draft && !phone.draft.sent;
        const clip = editable ? btn(draft ? 'ask:draft' : 'ask:remark', icon('camera', 19), 'lv-iconbtn', draft ? '截下草稿拿去问 TA' : '截下备注拿去问 TA') : '';
        return `<header class="lv-peek-bar">${btn('up', icon('back', 20), 'lv-iconbtn', '返回')}<div><b>${heading}</b>${note ? `<small>${esc(note)}</small>` : ''}</div>${clip}</header>${books}
            <div class="lv-peek-body" data-page="${esc(page)}">${view.body}</div>${view.foot}
            ${btn('home', '', 'lv-peek-indicator', '回桌面')}`;
    }

    function dialogHTML() {
        if (dialog === 'remark') return remarkForm(phone);
        if (dialog === 'zoom') return btn('cancel', `<img alt="大图" src="${esc(zoom)}">`, 'lv-peek-zoom', '关闭大图');
        if (dialog === 'send') return `<h2>替 TA 发出去？</h2><p>这句话会留在你们的聊天里。</p><div class="lv-sheetactions">${btn('cancel', '算了', 'lv-link')}${btn('send-draft', '发送', 'lv-primary')}</div>`;
        const row = rowOf(pick);
        if (!row) return '';
        if (dialog === 'line') return lineForm(row);
        return itemDialog(row, { draw: phone.readOnly && draw?.available ? { available: true, of: desc => ({ src: draw.of(desc).src }) } : draw, canAsk: !phone.readOnly, canNote: !phone.readOnly && 'title' in row, canRecord: !phone.readOnly && !!data.canMarkForStory?.(id) });
    }

    function paint({ keep = true } = {}) {
        if (!el.isConnected) return;
        const top = keep ? el.querySelector('.lv-peek-body')?.scrollTop : 0;
        const card = dialog && dialogHTML();
        el.dataset.peek = page;
        el.toggleAttribute('data-secret', page === 'notes' && secret);
        el.innerHTML = status(clock(), shown(), phone?.readOnly) + screen() + (card ? `<div class="lv-peek-shade"><section role="dialog" aria-modal="true" aria-label="这一条">${card}</section></div>` : '');
        const body = el.querySelector('.lv-peek-body');
        if (body) body.scrollTop = !keep && (page === 'mine' || page === 'thread') ? body.scrollHeight : top ?? 0;
        if (page === 'mine' && body) {
            for (const img of body.querySelectorAll('.lv-shot img')) {
                img.dataset.act = 'zoom';
                if (!keep) img.onload = () => { body.scrollTop = body.scrollHeight; };
            }
        }
        // 弹出面板时，底下那层不接焦点。
        if (card) for (const child of el.children) if (!child.matches('.lv-peek-shade')) child.inert = true;
        (el.querySelector('.lv-peek-shade input') ?? el.querySelector('.lv-peek-shade button') ?? el).focus({ preventScroll: true });
    }

    /** 要请求的都走这里。等的时候能退回去翻别的，晚到的结果不抢当前这一屏。 */
    async function load(run) {
        const mine = ++turn;
        busy = true; error = '';
        paint({ keep: false });
        let failure = '';
        try { await run(); } catch (e) { failure = e.message || '这次没写成，再点一下重试'; }
        if (!el.isConnected) return;
        phone = peek.get(id) ?? phone;
        if (mine !== turn) return;
        busy = false;
        error = failure;
        paint({ keep: false });
    }
    function show(next, key = '') {
        turn++;
        [page, ref, dialog, error, busy, secret] = [next, key, '', '', false, false];
        phone = peek.get(id) ?? phone;
        if (app()) {
            const ready = phone.readOnly || phone.pages[page]?.visit === phone.visits && phone.seen.includes(page);
            if (!ready) return load(() => peek.open(id, page));
        }
        paint({ keep: false });
    }
    const unlock = () => {
        if (busy) { queued = true; paint(); }
        else if (phone) show('home');
    };
    async function enter(refresh = false) {
        page = 'lock';
        queued = false;
        fresh = refresh;
        await load(() => peek.enter(id, { fresh }));
        if (!el.isConnected || page !== 'lock') return;
        if (!phone && !error) { leave(); ui.toast('这一楼还没看过这部手机'); }
        else if (queued && !error) unlock();
    }
    async function touch(run, done) {
        try {
            phone = await run();
            dialog = '';
            paint({ keep: false });
            ui.toast(done);
        } catch (e) { showError(ctx, e); }
    }

    wire(el, {
        unlock, home: () => show('home'),
        zoom: (_, img) => { zoom = img.src; dialog = 'zoom'; paint(); },
        'confirm-send': () => { dialog = 'send'; paint(); },
        app: key => show(key), mine: () => show('mine'), hidden: () => show('hidden'),
        alt: async () => { show('alt'); if (!phone.readOnly) try { await data.feed.alts.discover(id); } catch (e) { showError(ctx, e); } },
        thread: async key => { const unread = rowOf(key).unread;
            show('thread', key);
            if (phone.readOnly) return;
            try {
                await peek.read(id, key);
                phone = peek.get(id);
                if (unread && el.isConnected) ui.toast('已读，未读红点消失了');
            } catch (e) { showError(ctx, e); } },
        book: async key => {
            secret = key === 'secret';
            paint({ keep: false });
            el.querySelector('.lv-peek-books [aria-selected=true]')?.focus({ preventScroll: true });
            if (secret) try { phone = await peek.openSecret(id) ?? phone; } catch (e) { showError(ctx, e); }
        },
        up: () => show(UP[page] ?? 'home'), 'put-back': leave,
        fresh: () => enter(true), retry: () => (page === 'lock' ? enter(fresh) : show(page)),
        item: key => { [pick, dialog] = [key, 'item']; paint(); },
        cancel: () => { dialog = ''; paint(); },
        'ask-remark': () => { dialog = 'remark'; paint(); }, 'ask-line': key => { if (key) pick = key; dialog = 'line'; paint(); },
        'send-draft': () => touch(() => peek.sendDraft(id), '发出去了'),
        develop: () => draw.make(rowOf(pick).desc, { contactId: id, place: 'peek' }).catch(e => showError(ctx, e)),
        ask: key => { dismiss(); ui.navigate(`chat/${id}/peek/${key}`); },
        record: key => { scope.dispose(); openClipRecord(ctx, id, key, () => openPeek(ctx, id, onBack)); },
    }, { submit: event => {
        const text = event.target.elements.text.value;
        return event.target.dataset.form === 'remark' ? touch(() => peek.setRemark(id, text), '备注改好了') : touch(() => peek.addLine(id, pick, text), '添上了');
    } });
    el.oncontextmenu = event => {
        const target = event.target.closest('[data-act^="item:"]');
        if (!target || phone.readOnly) return;
        event.preventDefault();
        target.click();
    };
    el.ontouchstart = e => { startY = e.touches[0].clientY; };
    el.ontouchend = e => {
        if (page === 'lock' && startY - e.changedTouches[0].clientY > 36 && !error) unlock();
    };
    el.addEventListener('click', e => {
        if (page === 'lock' && !error && !e.target.closest('[data-act]')) unlock();
    });
    el.onkeydown = e => {
        if (e.key !== 'Escape' || e.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        if (dialog) { dialog = ''; paint(); } else if (page === 'home' || page === 'lock') leave(); else show(UP[page] ?? 'home');
    };
    if (phone && !phone.stale || phone?.readOnly) paint(); else enter();
}
