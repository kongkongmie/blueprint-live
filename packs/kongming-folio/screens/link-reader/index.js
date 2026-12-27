import { safeHttpUrl, safeImageSrc } from '../../../../src/apps/kit.js';
import { btn, esc, icon } from '../../parts.js';
import { wire } from '../shared.js';

async function copyLink(el, url, status) {
    const doc = el.ownerDocument;
    try {
        await doc.defaultView.navigator.clipboard.writeText(url);
    } catch {
        const field = doc.createElement('textarea');
        field.value = url;
        field.readOnly = true;
        field.setAttribute('aria-label', '原文链接');
        status.replaceChildren(field);
        field.focus();
        field.select();
        try { if (!doc.execCommand('copy')) return; } catch { return; }
    }
    status.textContent = '链接已复制';
}

export function openArticle(ctx, card) {
    const url = safeHttpUrl(card?.url);
    if (!url) return ctx.ui.toast('链接无效');
    const site = card.site || card.sourceLabel || new URL(url).hostname;
    const ctrl = new AbortController();
    ctx.ui.sheet((el, close) => {
        el.classList.add('lv-sheet-reader', 'lv-article');
        el.innerHTML = `<header>${btn('return', icon('back', 16) + '返回', 'lv-paperbtn')}<b>${esc(site)}</b></header>
            <article class="lv-reader-body" aria-live="polite"></article>
            <small role="status"></small>
            <footer>${btn('copy', '复制链接', 'lv-paperbtn')}<a class="lv-btn lv-primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">去外面读${icon('link', 14)}</a></footer>`;
        const body = el.querySelector('article');
        const status = el.querySelector('[role=status]');
        wire(el, { return: () => close(), copy: () => copyLink(el, url, status) });
        el.querySelector('a').onclick = () => { status.textContent = '已请求打开原文，若未跳转可复制链接'; };
        function show(page) {
            if (ctrl.signal.aborted) return;
            const cover = page && ctx.isEnabled() && ctx.theme.prefs.onlineAssets !== false && safeImageSrc(page.cover || card.cover);
            const note = page ? page.error : '正在读取原文…';
            const text = page?.text || card.desc || card.summary || '';
            body.innerHTML = `<h2>${esc(page?.title || card.title || site)}</h2>
                ${note ? `<div class="lv-article-note">${esc(note)}</div>` : ''}
                ${cover ? `<img alt="" referrerpolicy="no-referrer" src="${esc(cover)}">` : ''}
                <div class="lv-reader-prose">${String(text).split(/\n+/).map(p => `<p>${esc(p)}</p>`).join('')}</div>`;
            body.querySelector('img')?.addEventListener('error', e => e.target.remove());
            body.scrollTop = 0;
        }
        show();
        ctx.data.readArticle(url, ctrl.signal).then(show, () => show({ error: '读取中断，请刷新酒馆后重试' }));
    }, { ariaLabel: '阅读原文', onClose: () => ctrl.abort() });
}
