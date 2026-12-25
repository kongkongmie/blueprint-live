// 空明手札 · 现编分享仿真阅读抽屉（仅用于 origin:'fiction'；结构仿真 + 纯 --lv-* 跟随日夜换肤，严禁渲染可点外链）。
import { normalizeSharePayload } from '../../../src/ui/message-parts.js';
import { btn, esc, icon } from '../parts.js';
import { wire } from './shared.js';

const paras = text => String(text ?? '').split(/\n+/).map(s => s.trim()).filter(Boolean).map(p => `<p>${esc(p)}</p>`).join('');

function commentsHTML(list, heading = '评论区') {
    if (!Array.isArray(list) || !list.length) return '';
    return `<section class="lv-reader-comments"><h3>${esc(heading)}（${list.length}）</h3><ul>${list.map(c => `<li><span class="lv-sh-avatar">${esc(String(c.name || '友').slice(0, 1))}</span><div><div class="lv-reader-cline"><b>${esc(c.name || '网友')}</b>${c.handle ? `<small>@${esc(String(c.handle).replace(/^@/, ''))}</small>` : ''}${c.likes ? `<small>♡ ${esc(c.likes)}</small>` : ''}</div><p>${esc(c.text || '')}</p>${c.reply ? `<blockquote class="lv-reader-reply">${esc(c.reply)}</blockquote>` : ''}</div></li>`).join('')}</ul></section>`;
}

function tagsHTML(tags) {
    if (!Array.isArray(tags) || !tags.length) return '';
    return `<div class="lv-taglist">${tags.map(t => `<span class="lv-chip">#${esc(String(t).replace(/^#+/, ''))}</span>`).join('')}</div>`;
}

export function renderSharePageHTML(rawShare) {
    const sh = normalizeSharePayload(rawShare);
    const p = sh.page ?? {};
    const head = `<header class="lv-reader-head">${btn('close', icon('back', 16) + ' 返回聊天', 'lv-paperbtn')}<span class="lv-chip lv-chip-phone">${esc(sh.appLabel)} · TA 那边的</span></header>`;
    let body = '';

    if (sh.app === 'xhs') {
        const author = p.author || sh.preview.author || '手札笔记';
        const cover = p.coverText || p.title || sh.preview.title;
        const stats = [p.likes && `♡ ${p.likes}`, p.collects && `☆ ${p.collects}`, p.comments?.length && `💬 ${p.comments.length}`].filter(Boolean);
        body = `<div class="lv-xhs-author"><span class="lv-sh-avatar">${esc(author.slice(0, 1))}</span><b>${esc(author)}</b><small>笔记正文</small></div>`
            + `<div class="lv-xhs-cover"><strong>${esc(cover)}</strong></div>`
            + `<h2>${esc(p.title || sh.preview.title || '小红书笔记')}</h2>`
            + `<div class="lv-reader-prose">${paras(p.body || sh.preview.summary)}</div>`
            + tagsHTML(p.tags)
            + (stats.length ? `<div class="lv-reader-stats">${stats.map(s => `<span>${esc(s)}</span>`).join('')}</div>` : '')
            + commentsHTML(p.comments, '评论');
    } else if (sh.app === 'tweet' || sh.app === 'weibo') {
        const author = p.author || sh.preview.author || sh.appLabel;
        const handle = p.handle ? `@${String(p.handle).replace(/^@/, '')}` : '';
        const st = p.stats ?? {};
        const stats = [
            st.reposts != null && `转发 ${st.reposts}`,
            st.replies != null && `回复 ${st.replies}`,
            (st.likes ?? p.likes) != null && `赞 ${st.likes ?? p.likes}`,
        ].filter(Boolean);
        body = `<div class="lv-xhs-author"><span class="lv-sh-avatar">${esc(author.slice(0, 1))}</span><div><b>${esc(author)}</b>${handle ? `<small>${esc(handle)}</small>` : ''}</div>${p.time ? `<time class="lv-reader-time">${esc(p.time)}</time>` : ''}</div>`
            + (p.title ? `<h2>${esc(p.title)}</h2>` : '')
            + `<div class="lv-reader-prose lv-tweet-body">${paras(p.body || sh.preview.summary)}</div>`
            + tagsHTML(p.tags)
            + (stats.length ? `<div class="lv-reader-stats">${stats.map(s => `<span>${esc(s)}</span>`).join('')}</div>` : '')
            + commentsHTML(p.replies ?? p.comments, '回复');
    } else if (sh.app === 'takeout') {
        const items = Array.isArray(p.items) ? p.items : [];
        const list = items.length
            ? `<ul class="lv-receipt-items">${items.map(it => `<li><span>${esc(it.name)}${it.qty ? ` × ${esc(it.qty)}` : ''}</span><b>${it.price != null ? `¥${esc(String(it.price).replace(/^[¥￥]/, ''))}` : ''}</b></li>`).join('')}</ul>`
            : '';
        const total = p.total ? `<div class="lv-receipt-total"><span>合计</span><strong>¥${esc(String(p.total).replace(/^[¥￥]/, ''))}</strong></div>` : '';
        body = `<div class="lv-receipt-status"><strong>${esc(p.status || '配送中')}</strong>${p.eta ? `<small>${esc(p.eta)}</small>` : ''}</div>`
            + `<div class="lv-receipt-card"><h3>${esc(p.shop || p.title || '外卖小票')}</h3>${list}${total}${p.note ? `<p class="lv-note">备注：${esc(p.note)}</p>` : ''}${p.body ? `<div class="lv-reader-prose">${paras(p.body)}</div>` : ''}</div>`;
    } else if (sh.app === 'comment') {
        body = `<h2>${esc(p.source || p.title || '评论截图')}</h2>`
            + (p.body ? `<div class="lv-reader-prose">${paras(p.body)}</div>` : '')
            + commentsHTML(p.items ?? p.comments, '热门评论');
    } else if (sh.app === 'video') {
        const st = p.stats ?? {};
        const stats = [st.views && `▶ ${st.views}`, (st.likes ?? p.likes) && `♡ ${st.likes ?? p.likes}`].filter(Boolean);
        body = `<div class="lv-video-stage"><span class="lv-sh-play" aria-hidden="true">▶</span><b>${esc(p.title || sh.preview.title || '视频')}</b>${p.duration ? `<i class="lv-sh-dur">${esc(p.duration)}</i>` : ''}</div>`
            + `<div class="lv-xhs-author"><b>${esc(p.author || sh.preview.author || 'UP 主')}</b>${stats.length ? `<small>${esc(stats.join(' · '))}</small>` : ''}</div>`
            + `<div class="lv-reader-prose">${paras(p.body || sh.preview.summary)}</div>`
            + commentsHTML(p.comments, '评论');
    } else {
        body = `<div class="lv-slip-seal"><span>${esc(sh.appLabel)}</span>${p.time ? `<time>${esc(p.time)}</time>` : ''}</div>`
            + `<h2>${esc(p.title || sh.preview.title || sh.appLabel)}</h2>`
            + (p.author ? `<p class="lv-note">署名：${esc(p.author)}</p>` : '')
            + `<div class="lv-reader-prose">${paras(p.body || sh.preview.summary)}</div>`
            + tagsHTML(p.tags)
            + commentsHTML(p.comments, '附注 / 回复');
    }

    return `<div class="lv-reader-wrap">${head}<article class="lv-reader-body">${body}</article></div>`;
}

export function openShareReaderSheet(ctx, msg) {
    const sh = normalizeSharePayload(msg);
    if (sh.origin !== 'fiction') return;
    ctx.ui.sheet(renderSharePageHTML(sh), {
        ariaLabel: `${sh.appLabel}详情`,
        wire: s => {
            s.classList?.add?.('lv-sheet-reader');
            wire(s, {});
        },
    });
}
