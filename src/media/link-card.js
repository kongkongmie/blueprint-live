// 粘进聊天里的链接 → 一张卡片：先认分享文案，再读网页。只管文字怎么拆，不碰存档和界面。
import { safeHttpUrl, safeImageSrc } from './sanitize.js';
import { siteInfo } from './search.js';

const URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i;
const TITLE_MAX = 80, DESC_MAX = 160, BODY_MAX = 1200;
// App 分享时自动带的话，不是用户自己说的
const COPY = /复制(?:本条|此|这段|这条|打开|整段|链接|后)|打开【|打开(?:抖音|小红书|淘宝|京东|微博|知乎|快手|哔哩)|点击链接|直接打开|发布了一篇小红书笔记|\(?@(?:网易云音乐|QQ音乐|酷狗音乐|汽水音乐)\)?/;
// 拿到了等于没拿到的页面
const BLOCKED = /(?:^|[-–|·\s])登录\s*$|^(?:403|404|5\d\d)\b|forbidden|not found|access denied|just a moment|attention required|are you a robot|captcha|visitor system|验证码|安全验证|访问(?:验证|受限|异常|过于频繁)|请(?:先)?登录|登录(?:页|后)|页面(?:不见了|不存在|走丢了|找不到)|出错啦|^(?:登录|loading|抖音|淘宝|京东|微博|知乎|豆瓣|小红书|instagram|facebook|reddit|spotify)$/i;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', mdash: '—', ndash: '–', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', copy: '©' };

const point = n => { try { return String.fromCodePoint(n); } catch { return ''; } };
const decode = s => String(s ?? '').replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (all, hex, dec, name) =>
    (hex ? point(parseInt(hex, 16)) : dec ? point(Number(dec)) : ENTITIES[name.toLowerCase()] ?? all));
// 网页文字不可信：括号换成全角，免得冒充指令、标签或宏
const tame = s => s.replace(/[[\]<>]/g, ch => ({ '[': '【', ']': '】', '<': '〈', '>': '〉' })[ch]).replace(/\{\{/g, '｛｛').replace(/\}\}/g, '｝｝');
/** 外来的一行文字：解实体、换掉能冒充指令的括号、限长。 */
export const cleanLine = (raw, max) => line(raw, max);
const line = (raw, max) => {
    const text = tame(decode(raw)).replace(/\s+/g, ' ').trim();
    const chars = Array.from(text);
    return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : text;
};

/** 文字里的第一个网址；没有就是 null。 */
export function findLink(text) {
    const source = String(text ?? '');
    const hit = URL_RE.exec(source);
    if (!hit) return null;
    let raw = hit[0].replace(/[.,;:!?'*]+$/, '');
    if (raw.endsWith(')') && !raw.includes('(')) raw = raw.replace(/\)+$/, '');
    const url = safeHttpUrl(raw);
    return url && new URL(url).hostname.includes('.') ? { url, raw, index: hit.index } : null;
}

/** 拆分享文案：{ url, title, said }。title 是 App 自带的标题，said 是用户自己说的话。 */
export function readShareText(text) {
    const link = findLink(text);
    if (!link) return null;
    const source = String(text);
    const rest = source.replace(link.raw, ' ');
    const ahead = source.slice(0, link.index);
    const boxed = /【([^【】]{2,})】\s*$/.exec(ahead) ?? /([^\n]{2,}?\s[-_|]\s*(?:知乎|豆瓣|微博|小红书|哔哩哔哩|YouTube))\s*$/i.exec(ahead);
    const named = !COPY.test(rest) && boxed;
    if (named) return { url: link.url, title: line(cutSite(named[1]), TITLE_MAX), said: rest.replace(named[0].trim(), ' ').replace(/[^\S\n]+/g, ' ').trim() };
    if (!COPY.test(rest)) return { url: link.url, title: '', said: rest.replace(/[^\S\n]+/g, ' ').trim() };
    // 整段都是 App 拼的；和它不同行、又没有套话的，才算用户说的
    const said = [], shared = [];
    for (const row of source.split('\n')) (row.includes(link.raw) || COPY.test(row) ? shared : said).push(row);
    const body = shared.join(' ');
    const quoted = /「([^「」]{2,})」/.exec(body)?.[1] ?? /《([^《》]+)》/.exec(body)?.[0];
    const before = body.split(link.raw)[0].replace(/^[\d.\s]*(?:[A-Za-z]{1,4}:\/\s*)?复制打开[^，,]*[，,]\s*看看/, '')
        .replace(/【(?:淘宝|天猫|京东|小红书|抖音|快手)】/g, '').replace(/^【([^】]*的(?:作品|图文作品|视频))】/, '$1：').replace(/^【([^】]+)】.*$/, '$1');
    const vague = /发布了一篇小红书笔记/.test(before);
    return { url: link.url, title: line(cutSite(quoted ?? (vague ? '' : before)), TITLE_MAX), said: said.join('\n').trim() };
}

function cutSite(title) {
    return String(title).replace(/[-_\s|–—]*(?:哔哩哔哩_bilibili|哔哩哔哩|bilibili|知乎|小红书 - 你的生活兴趣社区|小红书|YouTube|微博)\s*$/i, '').replace(/[\s|\-–—_]+$/, '').trim();
}

function metas(html) {
    const out = {};
    for (const [tag] of html.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
        const attrs = {};
        for (const m of tag.matchAll(/([a-z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
        const key = (attrs.property ?? attrs.name ?? attrs.itemprop ?? '').toLowerCase();
        if (key && attrs.content && !(key in out)) out[key] = attrs.content;
    }
    return out;
}

const DROP = /<(script|style|noscript|svg|nav|header|footer|aside|form|template)\b[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi;
const paragraphs = html => decode(html.replace(/<br\s*\/?>|<\/(?:p|div|li|h\d|section|blockquote|tr)>/gi, '\n').replace(/<[^>]*>/g, ''))
    .split('\n').map(s => tame(s).replace(/\s+/g, ' ').trim()).filter(Boolean);

function articleText(html) {
    const clean = html.slice(0, 1_500_000).replace(DROP, ' ');
    const start = /<[a-z]+[^>]*\bid=["']js_content["'][^>]*>|<article\b[^>]*>/i.exec(clean);
    let rows = [];
    if (start) {
        const tail = clean.slice(start.index + start[0].length);
        const end = tail.search(/<\/article>/i);
        rows = paragraphs(end < 0 ? tail.slice(0, 60_000) : tail.slice(0, end));
    }
    if (rows.join('').length < 80) rows = paragraphs([...clean.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m => m[0]).join('')).filter(row => row.length >= 20); // 短句多半是按钮和栏目名
    const text = rows.join('\n');
    if (text.length < 80) return '';
    return text.length > BODY_MAX ? text.slice(0, BODY_MAX - 1) + '…' : text;
}

/** 网页源码 → { title, desc, cover, text }；登录页、验证页、空壳返回 null。 */
export function parsePage(html, url, reader = false) {
    const source = String(html ?? '');
    if ((source.slice(0, 20_000).match(/\uFFFD/g) ?? []).length > 20) return null; // 不是 UTF-8 的老网页
    const meta = metas(source.slice(0, 2_000_000));
    const raw = meta['og:title'] || meta['twitter:title'] || /<title[^>]*>([\s\S]*?)<\/title>/i.exec(source)?.[1] || '';
    const title = line(cutSite(decode(raw)), TITLE_MAX);
    if (!title || BLOCKED.test(title)) return null;
    const { app, label } = siteInfo(url);
    const desc = line(label === 'B站' ? videoNote(meta.description || meta['og:description']) : meta['og:description'] || meta.description || meta['twitter:description'], DESC_MAX);
    const image = decode(meta['og:image'] || meta['twitter:image'] || meta['og:image:url'] || meta.image).trim();
    let cover = '';
    try { cover = image && safeImageSrc(new URL(image, url).href.replace(/^http:/, 'https:')); } catch { /* 没有封面 */ }
    const text = reader ? readerText(source) : app === 'video' || /音乐$/.test(label) ? '' : articleText(source);
    return { title, ...(desc && desc !== title && { desc }), ...(cover && { cover }), ...(text && { text }) };
}

// B站的简介后面拼着播放数据和相关视频，只留简介和作者
function videoNote(raw) {
    const text = String(raw ?? '');
    const intro = text.split(/[,，]?\s*视频播放量/)[0].replace(/^-$/, '').trim();
    const author = /视频作者\s*([^,，]+)/.exec(text)?.[1]?.trim();
    return [author && `UP主 ${author}`, intro].filter(Boolean).join('。');
}

const isTweet = url => /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^/]+\/status\/\d+/i.test(url);

/** 读一次网页。visit 就是酒馆的代读接口；读不到返回 null。 */
export async function readPage(url, visit, signal) {
    if (isTweet(url)) {
        const data = JSON.parse(await visit(`https://publish.twitter.com/oembed?omit_script=1&url=${encodeURIComponent(url)}`, { signal, html: false }));
        const text = paragraphs(/<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(data.html ?? '')?.[0] ?? '').join('\n').slice(0, BODY_MAX);
        const author = line(data.author_name, 40);
        return text || author ? { title: author ? `${author}的推文` : '推文', ...(text && { desc: line(text, DESC_MAX), text }) } : null;
    }
    return parsePage(await visit(url, { signal, html: true }), url);
}

/** 仅供点开阅读，不把长正文放进消息卡。 */
export function parseArticle(html, url) {
    if (!safeHttpUrl(url) || siteInfo(url).app === 'video') return null;
    const clean = String(html ?? '').slice(0, 2_000_000).replace(DROP, ' ')
        .replace(/<(?:script|style|template)\b[\s\S]*$/i, '');
    const page = parsePage(clean.replace(/&(?:emsp|ensp);/gi, ' '), url, true);
    if (!page?.text || /环境异常|验证中心|安全检查|访问被拒绝|异常请求|登录注册|请完成验证/.test(page.title)) return null;
    return page;
}

function readerText(html) {
    const start = /<(div|section|span)\b[^>]*\b(?:id|class)=["'][^"']*\b(?:topic-richtext|topic-content|js_content|RichText|RichContent-inner|article-content|articleContent|post_content)\b[^"']*["'][^>]*>/i.exec(html)
        ?? /<(article)\b[^>]*>/i.exec(html);
    let rows;
    if (start) {
        const tail = html.slice(start.index + start[0].length);
        const tags = new RegExp('</?' + start[1] + '\\b[^>]*>', 'gi');
        let depth = 1, end = tail.length;
        for (const match of tail.matchAll(tags)) {
            depth += match[0][1] === '/' ? -1 : 1;
            if (!depth) { end = match.index; break; }
        }
        rows = paragraphs(tail.slice(0, end));
    } else {
        rows = paragraphs([...html.matchAll(/<p\b[^>]*>[\s\S]*?<\/p>/gi)].map(m => m[0]).join(''));
        if (rows.join('').length < 80) return '';
    }
    const text = rows.join('\n');
    if (/^(请先登录|登录后|请完成验证|请开启JavaScript|访问异常)/i.test(text)) return '';
    return text.length > 20000 ? text.slice(0, 19999) + '…' : text;
}
