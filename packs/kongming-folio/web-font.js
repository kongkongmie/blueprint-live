// 网络字体：用户自己填的网址。可以是字体文件，也可以是样式表（ZeoSeven、Google Fonts、jsdelivr 那种）。
// 样式表只当文本读，挑出字体面重写一遍；远端的其他样式一律不执行。
const FILE = /\.(?:ttf|otf|woff2?)$/i;
const MAX_CSS = 4 * 1024 * 1024;
const MAX_IMPORTS = 8;
const FAMILY = 'LiveOwn';

/** 粘贴整段 @import 或 <link> 也行，只取第一个 https 网址。 */
export function readFontLink(text) {
    const raw = /https:\/\/[^\s'"<>()\\;]+/i.exec(String(text ?? '').replaceAll('&amp;', '&'))?.[0];
    try { return raw ? new URL(raw).href : ''; } catch { return ''; }
}
export const isFontFile = url => FILE.test(new URL(url).pathname);

const clean = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
const nameOf = value => value.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
function httpsUrl(raw, base) {
    try { const url = new URL(raw.trim(), base); return url.protocol === 'https:' ? url.href.replace(/["\\\n]/g, encodeURIComponent) : ''; } catch { return ''; }
}

/** 一张样式表里可能有几款字，只用第一款（或 want 指定的那款）。 */
export function linkRules(css, base, want = '') {
    const faces = [];
    let family = want;
    for (const [, body] of clean(css).matchAll(/@font-face\s*\{([^{}]*)\}/gi)) {
        const get = key => new RegExp(`(?:^|;)\\s*${key}\\s*:\\s*([^;]+)`, 'i').exec(body)?.[1].trim() ?? '';
        const name = nameOf(get('font-family'));
        family ||= name;
        if (!name || name !== family) continue;
        const urls = [...get('src').matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]+))\s*\)/gi)]
            .map(m => httpsUrl(m[1] ?? m[2] ?? m[3], base)).filter(Boolean);
        const src = urls.find(url => /\.woff2(?:$|\?)/i.test(url)) ?? urls.find(url => !/\.(?:eot|svg)(?:$|[?#])/i.test(url));
        if (!src) continue;
        const range = get('unicode-range'), weight = get('font-weight');
        faces.push({ src, range: /^U\+[\dA-F?,U+\s-]+$/i.test(range) ? range : '',
            weight: /^(?:\d{1,4}(?:\s+\d{1,4})?|normal|bold)$/i.test(weight) ? weight : 'normal',
            italic: /^(?:italic|oblique)/i.test(get('font-style')) });
    }
    // 只有一种粗细就让它管全部，免得浏览器硬描粗。
    const single = new Set(faces.map(f => f.weight)).size < 2;
    return { family, rules: faces.map(f => `@font-face{font-family:${FAMILY};src:url("${f.src}");font-weight:${single ? '100 900' : f.weight};${f.italic ? 'font-style:italic;' : ''}font-display:swap;${f.range ? `unicode-range:${f.range}` : ''}}`) };
}

async function readCss(url, signal, fetcher) {
    const response = await fetcher(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw Error(`这个网址打不开（${response.status}）`);
    const text = await response.text();
    if (text.length > MAX_CSS) throw Error('这个样式表太大了');
    return text;
}

/** 返回 { css, name }；读不到字体就抛出能直接给用户看的话。 */
export async function webFont(url, { signal, fetcher = fetch } = {}) {
    if (isFontFile(url)) {
        const file = new URL(url).pathname.split('/').pop().replace(FILE, '');
        let name = file;
        try { name = decodeURIComponent(file); } catch { /* 名字里有坏的转义，照原样显示 */ }
        return { css: `@font-face{font-family:${FAMILY};src:url("${httpsUrl(url)}");font-weight:100 900;font-display:swap}`, name };
    }
    let text;
    try { text = await readCss(url, signal, fetcher); }
    catch (error) { throw error instanceof TypeError ? Error('连不上这个网址，或者对方不让别的网页用') : error; }
    let { family, rules } = linkRules(text, url);
    if (!rules.length) {
        // 有的样式表只是一串 @import，往里再读一层。
        const inner = [...clean(text).matchAll(/@import\s+(?:url\(\s*)?['"]?([^'"\s;)]+)/gi)].map(m => httpsUrl(m[1], url)).filter(Boolean).slice(0, MAX_IMPORTS);
        const sheets = await Promise.all(inner.map(async u => [await readCss(u, signal, fetcher).catch(() => ''), u]));
        for (const [css, base] of sheets) {
            const got = linkRules(css, base, family);
            family ||= got.family;
            rules = rules.concat(got.rules);
        }
    }
    if (!rules.length) throw Error('这个网址里没有字体。要字体文件的直链，或者字体站给的 CSS 地址');
    return { css: rules.join('\n'), name: family };
}

/** 真的取一个字试试，页面还没用上之前就知道行不行。用完把临时样式收走。 */
export async function tryWebFont(doc, url) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 20_000);
    const style = doc.createElement('style');
    try {
        const font = await webFont(url, { signal: abort.signal });
        style.textContent = font.css.replaceAll(`font-family:${FAMILY};`, 'font-family:LiveTry;');
        doc.head.appendChild(style);
        const late = new Promise((_, no) => abort.signal.addEventListener('abort', () => no(Error('等太久了')), { once: true }));
        const faces = await Promise.race([doc.fonts.load('16px LiveTry', '字a'), late]);
        if (!faces.length) throw Error('字体没有取下来');
        return { url, name: font.name.slice(0, 60) };
    } catch (error) {
        if (abort.signal.aborted) throw Error('等了 20 秒还没取下来，换个网址试试');
        if (error?.name === 'NetworkError' || error?.name === 'SyntaxError') throw Error('字体文件取不下来，可能是对方不让别的网页用，也可能文件坏了');
        throw error;
    } finally { clearTimeout(timer); style.remove(); }
}
