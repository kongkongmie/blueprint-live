// 消息体内核分发与纯 --lv-* 兜底渲染器（版式包零修改适配 share / image / multi-pack sticker 的底座）。
// 所有外链与图片源经 src/media/sanitize.js 消毒；现编分享（origin:'fiction'）严禁渲染可点外链。
import { safeHttpUrl, safeImageSrc } from '../media/sanitize.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const APP_LABELS = {
    xhs: '小红书',
    tweet: '推特',
    weibo: '微博',
    takeout: '外卖',
    comment: '评论区',
    video: '视频',
    web: '网页',
    custom: '手札',
};

/** 规整 kind:'share' 载荷，并对 url / thumb 做安全消毒。 */
export function normalizeSharePayload(msgOrShare) {
    const raw = msgOrShare?.share && typeof msgOrShare.share === 'object'
        ? msgOrShare.share
        : (msgOrShare ?? {});
    const app = String(raw.app || 'web').trim() || 'web';
    const appLabel = String(raw.appLabel || APP_LABELS[app] || '分享').trim();
    const origin = raw.origin === 'web' ? 'web' : 'fiction';
    const url = origin === 'web' ? safeHttpUrl(raw.url) : '';
    const pv = raw.preview && typeof raw.preview === 'object' ? raw.preview : raw;
    const thumb = origin === 'web' ? safeImageSrc(pv.thumb ?? raw.thumb) : '';
    return {
        app,
        appLabel,
        origin,
        url,
        failed: !!raw.failed,
        preview: {
            title: String(pv.title ?? '').trim(),
            summary: String(pv.summary ?? '').trim(),
            author: String(pv.author ?? '').trim(),
            site: String(pv.site ?? pv.siteName ?? '').trim(),
            meta: String(pv.meta ?? '').trim(),
            thumb,
        },
        page: origin === 'fiction' && raw.page && typeof raw.page === 'object' ? raw.page : null,
    };
}

export function sanitizeImagePayload(image) {
    let status = ['ready', 'generating', 'failed'].includes(image?.status) ? image.status : (image?.src ? 'ready' : 'failed');
    const src = status === 'ready' ? safeImageSrc(image?.src) : '';
    if (status === 'ready' && !src) status = 'failed';
    return {
        src,
        alt: String(image?.alt ?? '').trim(),
        prompt: String(image?.prompt ?? '').trim(),
        provider: String(image?.provider ?? '').trim(),
        status,
    };
}

export function defaultSticker(ref) {
    const name = typeof ref === 'string' ? ref : String(ref?.name ?? '');
    const src = ref && typeof ref === 'object' && !ref.missing ? safeImageSrc(ref.src) : '';
    if (src) {
        return `<img class="lv-stickerimg" src="${esc(src)}" alt="${esc(name)}" loading="lazy" referrerpolicy="no-referrer" data-fallback="[${esc(name)}]" onerror="this.replaceWith(this.dataset.fallback||'')">`;
    }
    return `<span class="lv-stickerfallback">[${esc(name || '表情')}]</span>`;
}

/** 自然手机感分享气泡（纯 --lv-*）：按 app 呈现不同形态，web 点开阅读页（没接 visit 的版式包退回外链）、fiction 点开内部仿真页。 */
export function defaultShare(rawShare, ctx = {}) {
    const sh = normalizeSharePayload(rawShare);
    const safeApp = /^[a-z0-9_-]+$/i.test(sh.app) ? sh.app.toLowerCase() : 'custom';

    if (sh.origin === 'web') {
        const tag = esc(`来自网络 · ${sh.preview.site || sh.appLabel}`);
        if (sh.failed) {
            return `<div class="lv-share lv-share-web lv-share-failed lv-share-app-${safeApp}"><div class="lv-sh-body"><small class="lv-sh-badge">${tag}</small><b class="lv-sh-title">${esc(sh.preview.title || '网页分享')}</b><p class="lv-sh-sum">网页加载失败</p></div></div>`;
        }
        if (sh.url) {
            const thumb = sh.preview.thumb ? `<img class="lv-sharethumb" src="${esc(sh.preview.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '';
            return `<a class="lv-share lv-share-web lv-share-app-${safeApp}" href="${esc(sh.url)}" target="_blank" rel="noopener noreferrer"${ctx.msgId ? ` data-act="visit:${esc(ctx.msgId)}"` : ''}>${thumb}<div class="lv-sh-body"><small class="lv-sh-badge">${tag}</small><b class="lv-sh-title">${esc(sh.preview.title || sh.url)}</b>${sh.preview.summary ? `<p class="lv-sh-sum">${esc(sh.preview.summary)}</p>` : ''}<span class="lv-sh-foot"><em>${esc(sh.appLabel)}</em><i>点开读 ›</i></span></div></a>`;
        }
        return `<div class="lv-share lv-share-web lv-share-app-${safeApp}"><div class="lv-sh-body"><small class="lv-sh-badge">${tag}</small><b class="lv-sh-title">${esc(sh.preview.title || '网页分享')}</b>${sh.preview.summary ? `<p class="lv-sh-sum">${esc(sh.preview.summary)}</p>` : ''}</div></div>`;
    }

    const act = `open-share:${esc(ctx.msgId || '')}`;
    const p = sh.page ?? {};
    let inner = '';

    if (safeApp === 'xhs') {
        const cover = p.coverText || sh.preview.title || sh.appLabel;
        const foot = [sh.appLabel, sh.preview.author || p.author].filter(Boolean).join(' · ');
        inner = `<div class="lv-sh-cover"><span>${esc(cover)}</span></div>`
            + `<div class="lv-sh-body"><b class="lv-sh-title">${esc(sh.preview.title || '笔记')}</b>`
            + `${sh.preview.summary ? `<p class="lv-sh-sum">${esc(sh.preview.summary)}</p>` : ''}`
            + `<span class="lv-sh-foot"><em>${esc(foot)}</em><i>${esc(sh.preview.meta || '展开笔记 ›')}</i></span></div>`;
    } else if (safeApp === 'tweet' || safeApp === 'weibo') {
        const handle = p.handle ? `@${String(p.handle).replace(/^@/, '')}` : '';
        const head = [handle || sh.preview.author || p.author, sh.appLabel].filter(Boolean).join(' · ');
        const repCount = (p.replies ?? p.comments ?? []).length;
        const tail = repCount ? `${repCount} 条回复 ›` : (sh.preview.meta || '查看详情 ›');
        inner = `<div class="lv-sh-quote"><small class="lv-sh-badge">${esc(head)}</small>`
            + `<b class="lv-sh-title">${esc(sh.preview.title || sh.appLabel)}</b>`
            + `${sh.preview.summary ? `<p class="lv-sh-sum">${esc(sh.preview.summary)}</p>` : ''}`
            + `<span class="lv-sh-foot"><em>TA 那边的</em><i>${esc(tail)}</i></span></div>`;
    } else if (safeApp === 'takeout') {
        const items = Array.isArray(p.items) ? p.items : [];
        const dishLine = items.length ? items.slice(0, 2).map(it => `${it.name}${it.qty > 1 ? `×${it.qty}` : ''}`).join('、') : sh.preview.summary;
        const totalText = p.total ? `¥${String(p.total).replace(/^[¥￥]/, '')}` : '';
        const leftFoot = sh.preview.meta || [p.status || '配送中', totalText].filter(Boolean).join(' · ');
        inner = `<div class="lv-sh-ticket"><div class="lv-sh-toprow"><small class="lv-sh-badge">${esc(p.status || '外卖订单')}</small>${p.eta ? `<i>${esc(p.eta)}</i>` : ''}</div>`
            + `<b class="lv-sh-title">${esc(p.shop || sh.preview.title || '外卖订单')}</b>`
            + `${dishLine ? `<p class="lv-sh-sum">${esc(dishLine)}</p>` : ''}`
            + `<span class="lv-sh-foot"><em>${esc(leftFoot)}</em><i>订单详情 ›</i></span></div>`;
    } else if (safeApp === 'comment') {
        const items = Array.isArray(p.items) ? p.items : [];
        const top = items[0] ?? null;
        inner = `<div class="lv-sh-shot"><small class="lv-sh-badge">${esc(p.source || sh.preview.title || sh.appLabel)}</small>`
            + (top
                ? `<div class="lv-sh-cpreview"><span class="lv-sh-avatar">${esc(String(top.name || '友').slice(0, 1))}</span><div><b>${esc(top.name || '网友')}</b><p class="lv-sh-sum">${esc(top.text || '')}</p></div></div>`
                : `${sh.preview.summary ? `<p class="lv-sh-sum">${esc(sh.preview.summary)}</p>` : ''}`)
            + `<span class="lv-sh-foot"><em>评论截图</em><i>${items.length ? `共 ${items.length} 条 ›` : '查看评论 ›'}</i></span></div>`;
    } else if (safeApp === 'video') {
        inner = `<div class="lv-sh-video"><span class="lv-sh-play" aria-hidden="true">▶</span>${p.duration ? `<i class="lv-sh-dur">${esc(p.duration)}</i>` : ''}</div>`
            + `<div class="lv-sh-body"><b class="lv-sh-title">${esc(sh.preview.title || '视频')}</b>`
            + `${sh.preview.summary ? `<p class="lv-sh-sum">${esc(sh.preview.summary)}</p>` : ''}`
            + `<span class="lv-sh-foot"><em>${esc([sh.appLabel, sh.preview.author || p.author].filter(Boolean).join(' · '))}</em><i>看详情 ›</i></span></div>`;
    } else {
        inner = `<div class="lv-sh-slip"><small class="lv-sh-badge">${esc(sh.appLabel)} · TA 那边的</small>`
            + `<b class="lv-sh-title">${esc(sh.preview.title || sh.appLabel)}</b>`
            + `${sh.preview.summary ? `<p class="lv-sh-sum">${esc(sh.preview.summary)}</p>` : ''}`
            + `<span class="lv-sh-foot"><em>${esc(sh.preview.author || p.author || '')}</em><i>展笺细读 ›</i></span></div>`;
    }

    return `<button type="button" class="lv-btn lv-share lv-share-fiction lv-share-app-${safeApp}" data-act="${act}">${inner}</button>`;
}

export function defaultImageCard(rawImage) {
    const im = sanitizeImagePayload(rawImage);
    if (im.status === 'generating') {
        return `<div class="lv-imgcard lv-img-pending"><small>正在画图…</small>${im.prompt ? `<p>${esc(im.prompt)}</p>` : ''}</div>`;
    }
    if (im.status === 'failed') {
        return `<div class="lv-imgcard lv-img-failed"><small>图片暂不可见</small><p>${esc(im.alt || im.prompt || '图片生成失败')}</p></div>`;
    }
    const label = im.alt || im.prompt || '图片';
    return `<figure class="lv-imgcard"><img src="${esc(im.src)}" alt="${esc(label)}" loading="lazy" referrerpolicy="no-referrer" data-fallback="[图片]" onerror="this.replaceWith(this.dataset.fallback||'')">${im.prompt ? `<figcaption>${esc(im.prompt)}</figcaption>` : ''}</figure>`;
}

/** 通用消息体渲染分发：kind:'share' 按 shareApps[app] -> share -> defaultShare。 */
export function renderMessageBody(msg, packParts = {}, ctx = {}) {
    if (!msg) return '';
    if (msg.kind === 'sticker') {
        const ref = msg.resolvedSticker ?? msg.sticker;
        return typeof packParts.sticker === 'function' ? packParts.sticker(ref, ctx) : defaultSticker(ref);
    }
    if (msg.kind === 'share') {
        const sh = normalizeSharePayload(msg);
        const shareCtx = { ...ctx, msgId: ctx.msgId ?? msg.id ?? '' };
        const appFn = packParts.shareApps?.[sh.app];
        if (typeof appFn === 'function') return appFn(sh, shareCtx);
        if (typeof packParts.share === 'function') return packParts.share(sh, shareCtx);
        return defaultShare(sh, shareCtx);
    }
    if (msg.kind === 'image') {
        const safeImg = sanitizeImagePayload(msg.image);
        return typeof packParts.imageCard === 'function' ? packParts.imageCard(safeImg, ctx) : defaultImageCard(safeImg);
    }
    return esc(msg.text);
}
