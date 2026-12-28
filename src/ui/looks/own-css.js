// 自己写的气泡样式：清洗、逐行报错、复制和粘贴。写入前、读出后、导入备份后、套上之前都走 cleanOwn。
import { PROPS, parseValue, writeValue } from './css-values.js';

const MAX_TEXT = 4000, MAX_VALUE = 400, MAX_ROWS = 40;

/** 切成一条条声明，记下在第几行。括号没收尾、下一行又像新的一条时，就在这里断开，别把后面的全吞掉。 */
function pieces(text) {
    const out = [], lines = text.split(/\r\n?|\n/);
    let now = null, depth = 0;
    const end = () => { if (now?.text.trim()) out.push(now); now = null; depth = 0; };
    lines.forEach((line, at) => {
        if (now && (depth <= 0 || /^\s*[a-z-]+\s*:/i.test(line))) end();
        for (const ch of line) {
            if (ch === ';' && depth <= 0) { end(); continue; }
            if (ch === ';') { now.text += ch; end(); continue; }
            now ??= { from: at + 1, to: at + 1, text: '' };
            now.text += ch;
            now.to = at + 1;
            if (ch === '(') depth++;
            else if (ch === ')') depth--;
        }
        if (now) now.text += ' ';
    });
    end();
    return out;
}

function declare(text) {
    const fail = why => { throw new Error(why); };
    if (/[^\x20-\x7e\t]/.test(text)) fail('有中文或全角符号');
    if (/\/\*|\*\//.test(text)) fail('不收注释');
    if (/(?:url|src|image|image-set|cross-fade)\s*\(/i.test(text)) fail('不能引用图片和网址');
    if (/[\\{}<>@"'`]/.test(text)) fail('只写「属性: 值」');
    const cut = text.indexOf(':'), prop = text.slice(0, cut).trim().toLowerCase(), raw = text.slice(cut + 1).replace(/!\s*important\s*$/i, '').trim();
    if (cut < 0) fail('少了冒号');
    if (!PROPS[prop]) fail(`不收 ${prop.slice(0, 30) || '空属性'}`);
    if (!raw) fail('少了值');
    if (raw.length > MAX_VALUE) fail('太长了');
    const nodes = parseValue(raw);
    PROPS[prop](nodes);
    return [prop, writeValue(nodes)];
}

/** 返回 { css, list, bad }：css 是重新拼好的样式，bad 是没收下的行。supports 由页面传浏览器自己的判断，只会更严。 */
export function cleanOwn(input, supports = null) {
    const list = new Map(), bad = [];
    for (const piece of pieces(typeof input === 'string' ? input.slice(0, MAX_TEXT) : '')) {
        try {
            const [prop, value] = declare(piece.text);
            if (supports && !supports(prop, value)) throw new Error('浏览器不认这个值');
            if (!list.has(prop) && list.size >= MAX_ROWS) throw new Error(`最多 ${MAX_ROWS} 条`);
            list.delete(prop); // 后写的排后面，简写和单边的先后才对
            list.set(prop, value);
        } catch (error) { bad.push({ from: piece.from, to: piece.to, why: error.message }); }
    }
    return { css: [...list].map(([prop, value]) => `${prop}: ${value};`).join('\n'), list: [...list], bad };
}

let seen = null; // 外观每次重画都会过一遍，同样的字不重洗
export function cleanBubbleCss(raw) {
    const me = typeof raw?.me === 'string' ? raw.me : '', ta = typeof raw?.ta === 'string' ? raw.ta : '';
    if (seen?.me !== me || seen.ta !== ta) seen = { me, ta, out: { me: cleanOwn(me).css, ta: cleanOwn(ta).css } };
    return { ...seen.out };
}

const HEAD = '蓝图 Live 气泡', NAMES = { me: '[我的]', ta: '[TA 的]' };
export function writeShare(raw) {
    const css = cleanBubbleCss(raw);
    return [HEAD, ...['me', 'ta'].filter(side => css[side]).flatMap(side => [NAMES[side], css[side]])].join('\n');
}
/** 认出别人分享的一整段；不是分享就返回 null。只拆开，不清洗。 */
export function readShare(text) {
    let side = null;
    const out = { me: [], ta: [] };
    for (const line of String(text ?? '').slice(0, MAX_TEXT * 2 + 200).split(/\r\n?|\n/)) {
        const mark = /^\s*[[【]\s*(我的|TA\s*的)\s*[\]】]\s*$/i.exec(line);
        if (mark) side = mark[1] === '我的' ? 'me' : 'ta';
        else if (side) out[side].push(line);
    }
    return side ? { me: out.me.join('\n').trim(), ta: out.ta.join('\n').trim() } : null;
}
