import { patchRows } from '../../../../src/ui/patch-thread.js';
import { staleBackdrop } from '../backgrounds.js';
import { composerBond } from '../bond/chat.js';
import { watchBond } from '../bond/state.js';
import { wallBar } from '../chat-tools.js';
import { restoreThreadScroll } from './archive-reader.js';

export function bindThreadRefresh(page, v0, bodyHTML, composer, observe) {
    const { el, ctx, ui, data, ctl, id, select, scrollDown } = page;
    const { bodyEl } = page;
    page.refreshBody = (why = '') => {
        // 来消息时保留正在输入的昵称，结束编辑后再根据最新视图重画。
        if (bodyEl.querySelector?.('.lv-top .lv-nickinput') === el.ownerDocument?.activeElement && el.ownerDocument?.activeElement) return;
        select.sync();
        const v = ctl.view();
        const t = el.querySelector('.lv-thread');
        const prevTop = t ? t.scrollTop : 0;
        const prevHeight = t ? t.scrollHeight : 0;
        const stick = !t || t.scrollHeight - t.scrollTop - t.clientHeight < 80;
        // 收到下一条气泡或刷新已读状态时，点开过的语音与心声保持展开。
        const foldKey = node => node.className + node.closest('[data-msg]').dataset.msg;
        const opened = new Set(Array.from(bodyEl.querySelectorAll?.('.lv-audio[open], .lv-inner-voice[open]') ?? [], foldKey));
        patchRows(bodyEl, bodyHTML(v), '.lv-thread', { stale: staleBackdrop });
        if (opened.size) for (const node of bodyEl.querySelectorAll('.lv-audio, .lv-inner-voice')) node.open = opened.has(foldKey(node));
        composerBond(page, v);
        composer.refreshNote(v);
        if (id === 'brain') el.querySelector('[data-region=wall]').innerHTML = wallBar(ctx, !!el.querySelector('.lv-brain-welcome'));
        composer.refreshQuoteAndSend(v);
        select.paint();
        const nextT = el.querySelector('.lv-thread');
        restoreThreadScroll(why, nextT, { prevTop, prevHeight, stick, scrollDown });
        // 正看着的时候冒出来的，不算未读
        if (!v.typing && ['added', 'typing', 'turn'].includes(why) && !el.ownerDocument?.hidden && ui.isExpanded?.() !== false) ctl.act('read');
        observe.observeRetractions();
        ctx.ui.onRefreshed?.(v);
    };

    const { refreshBody } = page;
    composerBond(page, v0);
    watchBond(ctx, () => refreshBody(), id);
    ui.refreshChat = why => refreshBody(why);
    ui.onLeave(data.on?.('draw:changed', () => refreshBody()) ?? (() => {}));
    ui.onLeave(() => { ui.refreshChat = null; });
    const originalHome = v0.homeChat?.chatId;
    ui.onRefresh(() => {
        if (originalHome !== data.getContact(id)?.homeChat?.chatId) return ui.refresh();
        refreshBody();
    });
    scrollDown();
    observe.observeRetractions();
    ui.onLeave(observe.cancel);
}
