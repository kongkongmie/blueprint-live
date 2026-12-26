// 查手机：一部完整的「TA 的手机」。桌面、各个 App 和动手的面板在 peek/ 里，这里管打开、翻页和请求。
import { shownName } from '../../../src/apps/kit.js';
import { btn, esc, icon } from '../parts.js';
import { openClipRecord } from './chat/story-record.js';
import { desktop, wallpaper } from './peek/desktop.js';
import { itemDialog, lineForm, remarkForm } from './peek/dialog.js';
import { appPage, minePage, mineTitle, threadPage, weiboPage } from './peek/pages.js';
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
    let phone = peek.get(id), page = 'home', ref = '', pick = '', dialog = '', busy = '', error = '', turn = 0;
    const scope = data.scope();
    const leave = () => { scope.dispose(); if (el.isConnected) onBack(); };
    const dismiss = () => { scope.dispose(); if (el.isConnected) ui.closeSheet(); };
    scope.on('enabled:changed', dismiss);
    scope.on('chat:switched', dismiss);
    // 换了楼层或候选，这部手机不再是刚才那部。
    scope.on('floor:changed', () => { if (!busy && phone && peek.get(id)?.at !== phone.at) dismiss(); });
    scope.on('draw:changed', () => { if (!busy) paint(); });
    ui.onLeave(scope.dispose);

    const app = () => phone?.apps.find(item => item.key === page);
    const rowOf = key => Object.values(phone.pages).flatMap(p => p.rows).flatMap(row => [row, ...(row.lines ?? [])]).find(row => row.id === key);
    const clock = () => formatClockDisplay(ui.clockState(), ui.storyNow());
    const waiting = text => `<div class="lv-peek-wait" role="status"><span aria-hidden="true"></span><p>${text}</p></div>`;
    const failed = () => `<div class="lv-peek-failed" role="alert"><p>${esc(error)}</p>${btn('retry', '再试一次', 'lv-paperbtn')}</div>`;

    function screen() {
        if (page === 'home') {
            if (!phone || busy) return `${wallpaper(phone?.wallpaper, draw)}<div class="lv-peek-desk">${error ? failed() : waiting('屏幕亮起来了')}${btn('put-back', `${icon('back', 17)}放回去`, 'lv-peek-away')}</div>`;
            return desktop(phone, { clock: clock(), draw });
        }
        const thread = page === 'thread' ? rowOf(ref) : null;
        const { title, note = '' } = page === 'mine' ? mineTitle(phone) : { title: thread?.name ?? { hidden: '隐藏相册', weibo: '微博', alt: '@' + (data.feed.alts.of(id)?.handle ?? '小号') }[page] ?? app()?.name };
        const view = page === 'mine' ? minePage(phone, shown()) : { foot: '', body: error ? failed() : busy ? waiting(`正在打开${esc(title)}`)
            : thread ? threadPage(thread, owner, shown()) : page === 'weibo' || page === 'alt' ? weiboPage(data.feed, id, owner, page === 'alt')
                : appPage(phone, page === 'hidden' ? phone.apps.find(item => item.key === 'album') : app(), { draw, hidden: page === 'hidden' }) };
        return `<header class="lv-peek-bar">${btn('up', icon('back', 20), 'lv-iconbtn', '返回')}<div><b>${esc(title)}</b>${note ? `<small>${esc(note)}</small>` : ''}</div></header>
            <div class="lv-peek-body" data-page="${page}">${view.body}</div>${view.foot}`;
    }

    function dialogHTML() {
        if (dialog === 'remark') return remarkForm(phone);
        const row = rowOf(pick);
        if (!row) return '';
        if (dialog === 'line') return lineForm(row);
        return itemDialog(row, { draw, canAsk: !phone.readOnly, canNote: !phone.readOnly && 'title' in row, canRecord: !!data.canMarkForStory?.(id) });
    }

    function paint({ keep = true } = {}) {
        if (!el.isConnected) return;
        const top = keep ? el.querySelector('.lv-peek-body')?.scrollTop : 0;
        const card = dialog && dialogHTML();
        el.innerHTML = screen() + (card ? `<div class="lv-peek-shade"><section role="dialog" aria-modal="true" aria-label="这一条">${card}</section></div>` : '');
        const body = el.querySelector('.lv-peek-body');
        if (body) body.scrollTop = !keep && (page === 'mine' || page === 'thread') ? body.scrollHeight : top ?? 0;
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
        [page, ref, dialog, error, busy] = [next, key, '', '', false];
        phone = peek.get(id) ?? phone;
        if (app()) {
            const ready = phone.readOnly || phone.pages[page]?.visit === phone.visits && phone.seen.includes(page);
            if (!ready) return load(() => peek.open(id, page));
        }
        paint({ keep: false });
    }
    const enter = async options => {
        const had = phone;
        await load(() => peek.enter(id, options));
        // 上次的还在就先看上次的，不让一次失败挡住整部手机。
        if (error && had) { ui.toast(error); error = ''; paint(); }
    };
    async function touch(run, done) {
        try {
            phone = await run();
            dialog = '';
            paint({ keep: false });
            ui.toast(done);
        } catch (e) { showError(ctx, e); }
    }

    wire(el, {
        app: key => show(key), mine: () => show('mine'), hidden: () => show('hidden'),
        alt: async () => { show('alt'); if (!phone.readOnly) try { await data.feed.alts.discover(id); } catch (e) { showError(ctx, e); } },
        thread: async key => { show('thread', key); try { phone = await peek.read(id, key); } catch (e) { showError(ctx, e); } },
        up: () => show(UP[page] ?? 'home'), 'put-back': leave,
        fresh: () => enter({ fresh: true }), retry: () => (page === 'home' ? enter() : show(page)),
        item: key => { [pick, dialog] = [key, 'item']; paint(); },
        cancel: () => { dialog = ''; paint(); },
        'ask-remark': () => { dialog = 'remark'; paint(); }, 'ask-line': () => { dialog = 'line'; paint(); },
        'send-draft': () => touch(() => peek.sendDraft(id), '发出去了'),
        develop: () => draw.make(rowOf(pick).desc, { contactId: id, place: 'peek' }).catch(e => showError(ctx, e)),
        ask: key => { dismiss(); ui.navigate(`chat/${id}/peek/${key}`); },
        record: key => { scope.dispose(); openClipRecord(ctx, id, key, () => openPeek(ctx, id, onBack)); },
    }, { submit: event => {
        const text = event.target.elements.text.value;
        return event.target.dataset.form === 'remark' ? touch(() => peek.setRemark(id, text), '备注改好了') : touch(() => peek.addLine(id, pick, text), '添上了');
    } });
    el.onkeydown = e => {
        if (e.key !== 'Escape' || e.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        if (dialog) { dialog = ''; paint(); } else if (page === 'home') leave(); else show(UP[page] ?? 'home');
    };
    if (phone && !phone.stale || phone?.readOnly) paint(); else enter();
}
