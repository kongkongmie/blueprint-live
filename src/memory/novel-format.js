// 酒馆正文 → 手机小说页（纯函数）：正文留下，状态栏、小剧场这类附加块拆出来单独收着，思考和摘要不要。
// 手机正文只接收纯文字。预设网页另走沙箱。
const token = index => '\uE000' + index + '\uE001';
const TITLES = {
    top_blueprint: '状态栏', novel_header: '标题', status_bar: '状态栏', statusbar: '状态栏', status: '状态栏', 状态栏: '状态栏', prologue: '序',
    branches: '剧情分支', snow: '小剧场', ccd: '小剧场', forum: '论坛', rumor_forum: '论坛', jianshouji: '捡手机', tuyaban: '涂鸦板', beiwanglu: '备忘录',
    成就: '成就', 成就表: '成就', 时间线: '时间线', 网文元素: '远景', disco: '内心之声', 里世界: '里世界', hc: '段评',
};
const DROP = 'think|thinking|analysis|reasoning|imgthink|imagethink|tag_think|Preprint|ECoT|KERNEL|meow_FM|meow_AM|finish|disclaimer|UpdateVariable|tableEdit|style|script';
const HTML = 'content|live|p|br|hr|b|i|u|s|em|strong|span|div|font|small|big|sub|sup|ruby|rt|rp|mark|del|ins|a|img|h[1-6]|ul|ol|li|blockquote|center|table|thead|tbody|tr|td|th|code|pre|q|summary|html|head|body|title|meta|link|kbd|svg|section|article|main|header|footer|button|input|label';
const NAME = '[A-Za-z_\\u4e00-\\u9fa5][\\w\\u4e00-\\u9fa5-]*';
const KNOWN = Object.keys(TITLES).join('|');
const dropPaired = new RegExp(`<(${DROP})\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>`, 'gi');
const dropHead = /^[\s\S]*<\/(?:think|thinking|Preprint|ECoT|KERNEL)\s*>/i; // 只剩收尾标签：前面全是思考
const dropOpen = new RegExp(`<(?:${DROP})\\b[^>]*>[\\s\\S]*$`, 'i');
const paired = new RegExp(`<(details|(?!(?:${HTML})(?![\\w\\u4e00-\\u9fa5-]))${NAME})(?:\\s[^>]*)?>([\\s\\S]*?)<\\/\\1\\s*>`, 'gi');
const unclosed = new RegExp(`<(${KNOWN}|details)(?:\\s[^>]*)?>([\\s\\S]*?)(?=\\n\\s*<(?!ccd)(?:${KNOWN})[^>\\n]*>|$(?![\\s\\S]))`, 'gi'); // 到下一个附加块为止
const fence = /(```|~~~)[^\n]*\n([\s\S]*?)(?:\1|$(?![\s\S]))/g;

/** 去掉网页标签，只留字。 */
function plain(text) {
    return String(text ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<(style|script)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
        .replace(/<br\s*\/?>|<\/(?:p|div|li|tr|h[1-6]|summary|section|blockquote)\s*>/gi, '\n').replace(new RegExp(`<\\/?${NAME}(?:\\s[^<>]*)?\\/?>|<!doctype[^>]*>`, 'gi'), '')
        .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
        .replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

/** 模型写的一整楼 → { body, extras:[{ title, text }] }。还没写完的块也不漏进正文。 */
export function splitNovel(mes, parts) {
    const extras = [];
    const keep = (tag, inner) => {
        const summary = /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(inner);
        const known = Object.entries(TITLES).find(([key]) => key.toLowerCase() === tag.toLowerCase())?.[1];
        const heading = summary ? plain(summary[1]).replace(/^[\s—-]+|[\s—-]+$/g, '') : '';
        let text = plain(summary ? inner.replace(summary[0], '') : inner).replace(/\uE000\d+\uE001/g, '');
        if (known === '段评') text = text.split('|').slice(5).join('\n') || text;
        if (!text || /^无[。.]?$/.test(text)) return '';
        const title = known === '小剧场' && heading ? `${known} · ${heading}` : known ?? (heading || (/^details$/i.test(tag) ? '附加内容' : tag));
        if (parts) return token(parts.push({ title, text, tag }) - 1);
        const same = known === '段评' && extras.find(item => item.title === title);
        if (same) same.text += '\n\n' + text; else extras.push({ title, text });
        return '';
    };
    let text = String(mes ?? '').replace(/^\s*\[LOAD:\]/i, '').replace(dropPaired, '').replace(dropHead, '').replace(dropOpen, '').replace(/<!--[\s\S]*?(?:-->|$)/g, '');
    text = text.replace(/[\uE000\uE001]/g, '').replace(/(?:```|~~~)(?:html\s*|\s*)(?=<[!a-z])([\s\S]*?)(?:```|~~~|$)/gi, '');
    let bodyIndex = 0;
    text = text.replace(/image###((?:(?!image###)[\s\S])*?)(###|(?=image###)|$)/gi, (_, content, close) => {
        if (close !== '###') return '';
        const prompt = content.replace(/^\s*(?:<miao-title>[^\r\n]*?<\/miao-title>|\p{So}[^\r\n]*)\r?\n/u, '')
            .replace(/^\s*\[\[miao-size:[ \t]*[^\]\r\n]{0,40}\]\][ \t]*(?:\r?\n)?/i, '').trim();
        return parts && prompt ? token(parts.push({ prompt, bodyIndex: bodyIndex++ }) - 1) : '';
    }).replace(/image#{1,2}$/i, '');
    text = text.replace(paired, (_, tag, inner) => keep(tag, inner)).replace(unclosed, (_, tag, inner) => keep(tag, inner));
    const body = plain(text.replace(fence, (whole, _, inner) => /<(?:!doctype|html|div|style|body)\b/i.test(inner) ? keep('网页内容', inner) : inner)).replace(new RegExp(`<(?:\\/?(?:${NAME}[^<>\\n]*)?|!-*)$`), '').trim();
    if (parts) {
        const blocks = parts.splice(0);
        const chunks = body.split(/\uE000(\d+)\uE001/);
        chunks.forEach((value, i) => {
            if (i % 2) parts.push(blocks[Number(value)]);
            else if (value.trim()) parts.push({ text: value.trim() });
        });
        return { body: chunks.filter((_, i) => !(i % 2)).join('').trim(), extras: blocks };
    }
    return { body, extras };
}

/** 用户自己的正则处理过的正文：变成网页的不要，退回原文。 */
export const novelDisplay = (body, shown) => /```|<(?:!doctype|html|style|script|iframe)\b/i.test(shown ?? '') ? body : plain(shown);

const RUN = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|(“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|"[^"\n]*")/g;
function runs(line) {
    const out = [];
    let from = 0;
    const put = (kind, text) => { if (text) out.push({ kind, text }); };
    for (const m of line.matchAll(RUN)) {
        put('text', line.slice(from, m.index));
        put(m[1] ? 'strong' : m[2] ? 'think' : 'say', m[1] ?? m[2] ?? m[3]);
        from = m.index + m[0].length;
    }
    put('text', line.slice(from));
    return out;
}

/** 正文 → [{ kind:'p'|'head'|'quote', runs } | { kind:'rule' } | { kind:'phone', who, time, text }]。 */
export function novelParas(text) {
    return String(text ?? '').split(/\n+/).map(line => line.trim()).filter(Boolean).map(line => {
        if (/^(?:[-*_—＊]\s*){3,}$/.test(line)) return { kind: 'rule' };
        const phone = /^【([^【】@]+)@([^【】]*?\d[:：]\d{2}|[^【】:：]*)[:：]\s*(.*)】$/.exec(line);
        if (phone) return { kind: 'phone', who: phone[1].trim(), time: phone[2].trim(), text: phone[3].trim() };
        const lead = /^(#{1,6}|>)\s*(.+)$/.exec(line);
        return { kind: !lead ? 'p' : lead[1] === '>' ? 'quote' : 'head', runs: runs(lead?.[2] ?? line) };
    });
}

// 给原块两侧加定位符，保留整楼上下文（包括后面的摘要前瞻），不执行原文自带的网页。
export async function novelPages(mes, display) {
    const tags = [];
    const raw = String(mes).replace(/[\uE000\uE001]/g, '').replace(dropPaired, (all, tag) =>
        /^meow_[FA]M$/i.test(tag) ? all : '').replace(/<!--[\s\S]*?(?:-->|$)/g, '');
    const marked = raw.replace(/image###[\s\S]*?(?:###|$)/gi, '').replace(paired, (all, tag) => {
        if (/^meow_[FA]M$/i.test(tag)) return all;
        const parts = [];
        splitNovel(all, parts);
        if (!parts[0]?.tag) return all;
        const key = token(tags.push(all) - 1);
        return key + all + key;
    });
    const shown = await display(marked);
    if (!shown || shown === marked) return [];
    return tags.map((original, i) => {
        const key = token(i), start = shown.indexOf(key), end = shown.indexOf(key, start + key.length);
        if (start < 0 || end < 0) return '';
        const block = shown.slice(start + key.length, end);
        const html = /```(?:html)?\s*((?:<!doctype html[^>]*>\s*)?<html\b[\s\S]*?<\/html>)\s*```/i.exec(block)?.[1];
        return html && !original.includes(html) ? html : '';
    });
}
