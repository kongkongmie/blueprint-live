export const APP_ALIASES = {
    xhs: ['小红书', '红书', 'xhs', 'rednote'],
    tweet: ['推特', '推文', 'twitter', 'x', 'tweet'],
    weibo: ['微博', 'weibo'],
    takeout: ['外卖', '美团', '饿了么', '订单'],
    comment: ['评论', '评论区', '热评', '截图'],
    video: ['视频', 'b站', '哔哩哔哩', '抖音', 'bilibili', 'youtube', '油管'],
    web: ['网页', '链接', '文章', '网站', 'web'],
};

export function appOf(label) {
    const l = String(label ?? '').trim().toLowerCase();
    for (const [app, names] of Object.entries(APP_ALIASES)) if (names.some(n => n.toLowerCase() === l)) return app;
    return 'custom'; // 异世界：城南告示栏、宗门传讯…… 保留原名
}

const KEYMAP = { 作者: 'author', 发布者: 'author', 账号: 'handle', 时间: 'time', 状态: 'status', 店铺: 'shop', 商家: 'shop', 合计: 'total', 总计: 'total', 预计: 'eta', 送达: 'eta', 备注: 'note', 时长: 'duration', 来源: 'source', 点赞: 'likes', 赞: 'likes' };
const SUMMARY_LEN = 60;

/** 把一个现编分享块（开头行 + 内容行）组装成 share 对象。 */
export function buildFictionShare(label, title, lines) {
    const app = appOf(label);
    const body = [];
    const tags = [];
    const comments = [];
    const items = [];
    const meta = {};
    for (const raw of lines) {
        const line = raw.trim();
        if (!line) continue;
        const cm = /^评论\s+([^：:]{1,20})[：:]\s*(.+)$/.exec(line);
        if (cm) { comments.push({ name: cm[1].trim(), text: cm[2].trim() }); continue; }
        if (/^#\S/.test(line) && line.split(/\s+/).every(t => t.startsWith('#'))) { tags.push(...line.split(/\s+/).map(t => t.replace(/^#+/, '')).filter(Boolean)); continue; }
        const im = /^[-·•]\s*(.+?)(?:\s*[×xX*]\s*(\d+))?(?:\s*[¥￥]\s*([\d.]+))?$/.exec(line);
        if (im && (app === 'takeout' || im[2] || im[3])) { items.push({ name: im[1].trim(), ...(im[2] ? { qty: Number(im[2]) } : {}), ...(im[3] ? { price: Number(im[3]) } : {}) }); continue; }
        const km = /^([一-龥]{1,3})[：:]\s*(.+)$/.exec(line);
        if (km && KEYMAP[km[1]]) { meta[KEYMAP[km[1]]] = km[2].trim(); continue; }
        body.push(line);
    }
    const text = body.join('\n');
    const page = {
        title: String(title ?? '').trim() || (body[0] ?? '').slice(0, 30),
        body: text,
        ...(tags.length ? { tags } : {}),
        ...(comments.length ? { comments } : {}),
        ...(items.length ? { items } : {}),
        ...meta,
    };
    if (app === 'tweet' || app === 'weibo') { if (comments.length) { page.replies = comments; delete page.comments; } }
    if (app === 'comment') { page.items = comments.length ? comments : body.map(b => ({ name: '网友', text: b })); delete page.comments; page.source = meta.source ?? page.title; }
    const metaText = app === 'takeout' ? [page.status, page.total && `¥${String(page.total).replace(/^[¥￥]/, '')}`].filter(Boolean).join(' · ') : (page.likes ? `${page.likes} 赞` : '');
    return {
        app, appLabel: String(label).trim(), origin: 'fiction', url: '',
        preview: {
            title: page.title || page.shop || String(label).trim(),
            summary: (text || items.map(i => i.name).join('、') || comments[0]?.text || '').replace(/\s+/g, ' ').slice(0, SUMMARY_LEN),
            ...(page.author ? { author: page.author } : {}),
            ...(metaText ? { meta: metaText } : {}),
        },
        page,
    };
}

/** 真实条目（刷到的榜单 / 订阅）→ share 对象（只开话题，不带页面正文）。 */
// 样式与名字按结果的真实网站（site = { app, label }），不按模型想要的 App 冒充（搜到知乎就是知乎）。
export function buildWebShare(site, hit, safeUrl) {
    return {
        app: site.app, appLabel: site.label, origin: 'web', url: safeUrl,
        preview: { title: hit.title, summary: String(hit.summary ?? '').replace(/\s+/g, ' ').slice(0, SUMMARY_LEN), site: site.label || hit.site || '', ...(hit.from ? { from: hit.from } : {}) },
        page: null,
    };
}
