// 原文照抄：材料切成带编号的段，模型只写编号，程序按编号搬原文。纯函数。
import { dropComments } from '../macros.js';

const LONG_LINE = 200;
// 只去网页标签。人设里自己起的 <姓名>、<appearance> 是内容，留着。
const HTML = 'a|abbr|article|aside|audio|b|big|blockquote|body|br|button|canvas|center|cite|code|dd|del|details|div|dl|dt|em|embed|figure|font|footer|form|h[1-6]|head|header|hr|html|i|iframe|img|input|ins|label|li|link|main|mark|meta|nav|ol|p|path|pre|q|s|section|select|small|source|span|strong|sub|summary|sup|svg|table|tbody|td|textarea|tfoot|th|thead|tr|u|ul|video';
const HTML_TAG = new RegExp(`</?(?:${HTML})(?=[\\s/>])[^<>]*>`, 'gi');
const PANELS = /<(think|thinking|preprint|ecot|meow_FM|status|status_bar|statusbar|状态栏|StatusBlock|StatusPlaceHolderImpl|UpdateVariable|style|script)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi;
const FENCE = /^[ \t]*```([^\n`]*)\n([\s\S]*?)^[ \t]*```[ \t]*$/gm;
const CODE = /^(?:html?|css|js|javascript|ts|typescript|mermaid|svg|jsx|tsx|vue)$/i;
const isPage = code => /<(?:!doctype|html|head|body|style|script|div|span|table)\b/i.test(code);

/** 去掉代码、状态栏、网页标签和作者备注。围栏里写的是设定（YAML、XML 人设）就只拆围栏。 */
export function cleanMaterial(raw, { charName = '' } = {}) {
    const text = dropComments(String(raw ?? '').replace(/\r\n?/g, '\n'))
        .replace(FENCE, (_, lang, body) => CODE.test(lang.trim()) || isPage(body) ? '' : body)
        .replace(PANELS, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<%[\s\S]*?%>/g, '').replace(HTML_TAG, '');
    return charName ? text.replace(/\{\{\s*char\s*\}\}|<char>/gi, () => charName) : text;
}

/** 二百字以上的行按句子断开。句末的引号、括号跟着前一句。 */
function sentences(line) {
    if ([...line].length <= LONG_LINE) return [line];
    return line.match(/[\s\S]*?(?:[。？！；!?;]+[”’」』）)】"']*|\.(?=\s)|$)/g).filter(Boolean)
        .reduce((out, piece) => { if (piece.trim() || !out.length) out.push(piece); else out[out.length - 1] += piece; return out; }, []);
}

/**
 * 切段。sources: [{ title, content }]。
 * segments[n - 1] = { id: n, source, line, raw }，raw 连着原来的换行和缩进，首尾相接就是原文。
 */
export function cutSegments(sources, { charName = '' } = {}) {
    const segments = [], cleaned = [];
    for (const item of Array.isArray(sources) ? sources : []) {
        const content = cleanMaterial(item?.content, { charName });
        if (!content.trim()) continue;
        const source = cleaned.length, first = segments.length + 1;
        cleaned.push({ ...item, title: String(item.title ?? '').trim() || '资料', content, first });
        content.split(/(?<=\n)/).forEach((line, at) => {
            const last = segments.at(-1);
            if (!line.trim()) { if (last?.source === source) last.raw += line; return; } // 空行归前一段，照抄时还在
            for (const raw of sentences(line)) segments.push({ id: segments.length + 1, source, line: at, raw });
        });
        cleaned.at(-1).last = segments.length;
    }
    return { segments, sources: cleaned };
}

/** 发给模型看的样子。用户占位写成「用户」，好让它认得是谁；搬运时用的仍是原文。 */
export function renderSegments({ segments, sources }) {
    return sources.map(source => `【${source.title}】\n` + segments.slice(source.first - 1, source.last)
        .map(({ id, raw }) => `[${id}] ${raw.replace(/\s+$/, '').replace(/\{\{\s*user\s*\}\}|<user>/gi, '用户')}`).join('\n')).join('\n\n');
}

const half = text => text.replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));

/** 「12-30、41」→ 编号列表。认全角、波浪线、「第12段」「[12]」；倒写、越界的丢掉并记下来。 */
export function readIds(text, total) {
    const ids = new Set(), bad = [];
    const source = half(String(text ?? '')).replace(/[（(][^（()）]*[^\d\s（()）、，,.\-~～][^（()）]*[)）]/g, ' '); // 括号里是解释
    const token = /(?:第|#|\[|【)?\s*(\d+)\s*(?:段|号|\]|】)?(?:\s*(?:[-~～—–−－―‐‑]+|至|到)\s*(?:第|#|\[|【)?\s*(\d+)\s*(?:段|号|\]|】)?)?/g;
    // 除了编号还有一串字，说明写成了句子，里面的数字不是编号
    const prose = source.replace(token, '').replace(/[\s、，,;；.。:：/|｜和与及\]】)）(（]|编号|原文/g, '').length > 4;
    if (prose) return { ids: [], bad, prose };
    for (const [whole, a, b] of source.matchAll(token)) {
        const from = Number(a), to = b === undefined ? from : Number(b);
        if (from > to || from < 1 || from > total) { bad.push(whole.trim()); continue; }
        if (to > total) bad.push(whole.trim());
        for (let id = from; id <= Math.min(to, total); id++) ids.add(id);
    }
    return { ids: [...ids].sort((x, y) => x - y), bad, prose };
}

/** 按编号搬原文，顺序照档案。同一行断开的几句接回去，换了来源空一行。 */
export function takeSegments(segments, ids) {
    const picked = [...new Set(ids)].sort((a, b) => a - b).map(id => segments[id - 1]).filter(Boolean);
    let out = '';
    picked.forEach((segment, i) => {
        const prev = picked[i - 1];
        if (prev && prev.source !== segment.source) out = out.trimEnd() + '\n\n';
        else if (prev && !out.endsWith('\n') && prev.line !== segment.line) out += '\n';
        out += segment.raw;
    });
    return out.trimEnd();
}
