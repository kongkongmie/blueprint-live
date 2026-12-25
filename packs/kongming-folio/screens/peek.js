import { buildPeekView } from '../../../src/apps/peek-view.js';
import { botanical } from '../art.js';
import { fakePhoto } from '../fake-photo.js';
import { btn, esc, icon } from '../parts.js';
import { formatClockDisplay, wire, withBusy } from './shared.js';

export const peekEntry = btn('peek', `${icon('phone', 19)}查看 TA 的手机${icon('right', 15)}`, 'lv-peek-entry');
const apps = [
    ['wechat', '微信', 'chat'], ['album', '相册', 'layers'], ['calls', '通话', 'phone'],
    ['notes', '备忘录', 'pen'], ['search', '搜索', 'search'], ['orders', '订单', 'archive'], ['weibo', '微博', 'weibo'],
];
const names = { ...Object.fromEntries(apps), remarks: '备注', lock: '锁屏', chats: '聊天', hidden: '隐藏相册', alt: '微博小号' };
const empty = '<div class="lv-peek-empty">空空的</div>';

function cover(page, view, owner, clock) {
    const home = page === 'home';
    const plate = `<div class="lv-peek-plate">${botanical()}<span>${icon(home ? 'home' : 'lock', 16)}
        ${esc(owner)} 的手机</span><strong>${esc(clock.clock)}</strong><span>${esc(clock.date)}</span></div>`;
    if (home) return plate + `<div class="lv-peek-grid">${apps.map(([key, title, glyph]) =>
        btn('visit:' + key, `<span>${icon(glyph, 26)}</span>${title}`)).join('')}</div>`;
    return plate + `<div class="lv-peek-caption">壁纸</div>${view.lock ? esc(view.lock.wallpaper) : '空空的'}
        <div class="lv-peek-caption">通知</div>${view.lock?.notifications.map(text =>
            `<div class="lv-peek-line">${icon('bell', 17)}<span>${esc(text)}</span></div>`).join('') || empty}`;
}

function contents(page, view) {
    const { rows, remarks } = view;
    const line = (glyph, title, detail, time) => `<div class="lv-peek-line">${icon(glyph, 18)}
        <span><b>${esc(title)}</b>${detail ? `<br>${esc(detail)}` : ''}</span><small>${esc(time)}</small></div>`;
    switch (page) {
        case 'wechat':
            return rows.map((row, i) => btn('thread:' + i,
                `<i>${esc(Array.from(row.name)[0])}</i><span><b>${esc(row.name)}</b>
                ${row.real ? '<small>你</small>' : ''}${row.pinned ? icon('pin', 14) : ''}${row.muted ? '<small>免打扰</small>' : ''}
                <br>${esc(row.last || '空空的')}</span><small>${esc(row.time)}</small>${icon('right', 13)}`, 'lv-peek-line')).join('')
                + '<div class="lv-peek-caption">联系人备注</div>'
                + (remarks ? [`你 · ${remarks.user}`, ...remarks.others].map(r => line('contacts', r)).join('') : empty);
        case 'chats':
            return rows.map(m => `<div class="lv-peek-message${m.outgoing ? ' lv-outgoing' : ''}">
                <small>${esc(m.speaker)}　${esc(m.time)}</small><div>${esc(m.text)}</div></div>`).join('') || empty;
        case 'album':
        case 'hidden':
            return (page === 'album' && view.hasHidden ? btn('visit:hidden',
                `${icon('lock', 17)}<span>隐藏相册</span>打开 ${icon('right', 14)}`, 'lv-peek-line lv-peek-hidden') : '')
                + `<div class="lv-peek-photos">${rows.map(photo => `<figure class="lv-peek-shot">${fakePhoto({ desc: photo.description })}
                    <figcaption>${esc(photo.time)}</figcaption></figure>`).join('')}</div>`
                + (rows.length ? '' : empty);
        case 'calls': return rows.map(r => line('phone', r.name, r.direction + ' · ' + r.duration, r.time)).join('') || empty;
        case 'notes': return rows.map(r => `<article class="lv-peek-note"><b>${esc(r.title)}</b><p>${esc(r.text)}</p></article>`).join('') || empty;
        case 'search': return rows.map(r => line('search', r)).join('') || empty;
        case 'orders': return rows.map(r => line('archive', r.type, r.text, r.time)).join('') || empty;
    }
}

// 微博不用另外生成：直接是 TA 已经发过的那些，和登录着的小号。
function weibo(page, feed, id, owner) {
    const alt = feed.alts.of(id);
    const list = posts => posts.map(p => `<article class="lv-peek-note"><p>${esc([p.text, p.topic].filter(Boolean).join(' ') || p.images?.[0]?.desc || '转发微博')}</p></article>`).join('') || empty;
    const account = (name, note, act) => { const inner = `${icon('persona', 18)}<span><b>@${esc(name)}</b></span><small>${note}</small>`;
        return act ? btn(act, inner + icon('right', 13), 'lv-peek-line') : `<div class="lv-peek-line">${inner}</div>`; };
    if (page === 'alt') return !alt ? empty : `<div class="lv-peek-caption">@${esc(alt.handle)}</div><p>${esc(alt.bio || '没写简介')}</p>
        ${alt.history.length ? `<small>曾用名　${esc(alt.history.join('、'))}</small>` : ''}${list(alt.posts)}`;
    return `<div class="lv-peek-caption">登录过的账号</div>${account(owner, '正在用')}${alt ? account(alt.handle, '已登录', 'visit:alt') : ''}
        <div class="lv-peek-caption">发过的微博</div>${list(feed.list('weibo').filter(p => p.author.kind === 'contact' && p.author.contactId === id).slice(0, 20))}`;
}

export function openPeek(ctx, id, onBack = ctx.ui.closeSheet) {
    const { data, ui } = ctx;
    if (!ctx.isEnabled()) return ui.toast('蓝图 Live 已关闭');
    const peek = data.peek;
    const owner = data.getContact(id).name;
    if (peek.get(id)) return start();
    ui.sheet(`<h2>查看 TA 的手机</h2><p class="lv-peek-info">内容由 AI 按人设现编，只在手机里成立。</p>
        <div class="lv-sheetactions">${btn('cancel-peek', '取消', 'lv-paperbtn')}${btn('start-peek', '打开手机', 'lv-primary')}</div>`, {
        ariaLabel: '首次查看说明',
        wire: el => wire(el, { 'cancel-peek': () => onBack(), 'start-peek': start }),
    });

    function start() {
        if (!ctx.isEnabled()) return ui.closeSheet();
        const el = ui.sheet('', { ariaLabel: 'TA 的手机' });
        el.classList.add('lv-peek');
        let snapshot, page = 'lock', index = 0, busy = '', error = '', dialog = '', puttingBack = false;
        const scope = data.scope();
        const dismiss = () => {
            scope.dispose();
            if (el.isConnected) ui.closeSheet();
        };
        scope.on('enabled:changed', dismiss);
        scope.on('chat:switched', dismiss);
        // 换了楼层或候选，这部手机的内容不再属于当前剧情。
        scope.on('floor:changed', () => {
            if (busy || puttingBack || !snapshot) return;
            const next = peek.get(id);
            if (next?.at === snapshot.at) snapshot = next;
            else dismiss();
        });
        ui.onLeave(scope.dispose);
        const clock = () => formatClockDisplay(ui.clockState(), ui.storyNow());

        function draw() {
            const view = snapshot && buildPeekView(snapshot, page, owner, index);
            const title = view?.title || names[page] || 'TA 的手机';
            const back = ['home', 'lock'].includes(page) ? icon('phone', 18) : btn('peek-back', icon('back', 18), 'lv-iconbtn', '返回');
            const missing = view?.missing ?? [];
            const body = !view || busy ? '' : ['home', 'lock'].includes(page) ? cover(page, view, owner, clock())
                : ['weibo', 'alt'].includes(page) ? weibo(page, data.feed, id, owner) : contents(page, view);
            const hint = missing.length ? `<div class="lv-peek-incomplete">还缺${missing.map(k => names[k]).join('、')}
                ${btn('complete', '补全剩下的', 'lv-link')}</div>` : '';
            const progress = `<div class="lv-peek-progress" role="status">${icon('layers', 32)}
                <b>${{ generate: '正在打开手机…', complete: '正在补全剩下的分区…', refresh: '正在重新生成…' }[busy]}</b><progress></progress></div>`;
            const returning = dialog === 'return';
            const notice = { always: '悄悄放回也会被察觉。', never: '悄悄放回不会被察觉。' }[data.getSettings().peek?.notice] || '悄悄放回也可能被察觉。';
            const confirm = returning
                ? `<h2>放回去</h2><p>${notice}主动坦白会在私聊里留下一条系统提示。</p>
                    ${btn('quiet', '悄悄放回', 'lv-primary')}${btn('confess', '主动坦白', 'lv-paperbtn')}`
                : `<h2>刷新手机内容？</h2><p>重新生成会覆盖这部手机的现有内容。你们的真实私聊会保留。</p>
                    ${btn('replace', '确认刷新', 'lv-primary')}`;
            el.innerHTML = `<header class="lv-peek-bar">${back}<b>${esc(title)}</b>
                ${view ? btn('ask-refresh', '刷新', 'lv-link') : ''}${btn('return-phone', '放回去', 'lv-paperbtn')}</header>
                <div class="lv-peek-body">${error ? `<div role="alert" class="lv-peek-incomplete">${esc(error)}
                    ${!view ? btn('retry', '重试', 'lv-link') : ''}</div>` : ''}
                ${busy ? progress : hint + body}</div>
                ${!busy && view && page === 'lock' ? btn('visit:home', '轻点解锁', 'lv-primary lv-peek-unlock') : ''}
                ${dialog ? `<div class="lv-peek-shade"><div role="dialog" aria-label="${returning ? '放回去' : '刷新确认'}" aria-modal="true">${confirm}
                    ${btn('cancel', returning ? '再看看' : '取消', 'lv-link')}</div></div>` : ''}`;
            // 外壳按未禁用按钮圈定 Tab 范围，二次确认时只保留弹框内按钮。
            if (dialog) for (const child of el.children) {
                if (child.classList.contains('lv-peek-shade')) continue;
                child.inert = true;
                for (const button of child.querySelectorAll('button')) button.disabled = true;
                if (child.matches('button')) child.disabled = true;
            }
            (el.querySelector('[data-act="cancel"]') || el).focus({ preventScroll: true });
            if (page === 'chats' && !error) {
                const bodyEl = el.querySelector('.lv-peek-body');
                bodyEl.scrollTop = bodyEl.scrollHeight;
            }
            return view;
        }

        async function visit(next) {
            page = next;
            error = '';
            // 读会话时重新取真实消息，翻看期间私聊也可能收到新回复。
            if (page === 'wechat' || page === 'chats') snapshot = peek.get(id) ?? snapshot;
            const { viewed } = draw();
            try {
                if (page === 'alt' && !data.floor?.status?.().historical) await data.feed.alts.discover(id);
                if (!puttingBack && ctx.isEnabled()) {
                    await Promise.all(viewed.filter(key => !snapshot.viewed.includes(key)).map(key => peek.markViewed(id, key)));
                }
            } catch (e) { if (el.isConnected) ui.toast(e.message); }
        }

        async function request(op) {
            if (busy || !ctx.isEnabled()) return;
            busy = op;
            dialog = error = '';
            draw();
            try {
                const result = await withBusy(ctx, { generate: '正在打开 TA 的手机…', complete: '正在补全剩下的分区…', refresh: '正在重新生成…' }[op] || '正在生成…', () => peek[op](id));
                if (!el.isConnected) return;
                snapshot = result;
                busy = '';
                await visit(op === 'complete' ? (page === 'chats' ? 'wechat' : page) : 'lock');
            } catch (e) {
                busy = '';
                error = e.message || '未能生成手机内容，请重试';
                if (el.isConnected) draw();
            }
        }

        async function putBack(confess) {
            if (!ctx.isEnabled()) return dismiss();
            if (puttingBack) return;
            puttingBack = true;
            try {
                const result = await peek.putBack(id, { confess });
                if (!el.isConnected) return;
                scope.dispose();
                onBack();
                ui.toast(result?.confessed ? '已在私聊里坦白' : '手机已放回');
            } catch (e) {
                puttingBack = false;
                if (el.isConnected) ui.toast(e.message);
            }
        }

        function ask(kind) {
            if (!snapshot && kind === 'return') {
                scope.dispose();
                return onBack();
            }
            if (puttingBack || (busy && kind === 'refresh')) return ui.toast('请等本次操作完成');
            dialog = kind;
            draw();
        }
        wire(el, {
            visit, thread: value => { index = Number(value); visit('chats'); },
            'peek-back': () => !busy && visit(({ chats: 'wechat', hidden: 'album', alt: 'weibo' })[page] || 'home'),
            'return-phone': () => ask('return'), quiet: () => putBack(false), confess: () => putBack(true),
            'ask-refresh': () => ask('refresh'), replace: () => request('refresh'),
            cancel: () => ask(''), complete: () => request('complete'), retry: () => request('generate'),
        });
        el.onkeydown = e => {
            if (e.key !== 'Escape' || e.isComposing) return;
            e.preventDefault();
            e.stopPropagation();
            ask(dialog ? '' : 'return');
        };
        request('generate');
    }
}
