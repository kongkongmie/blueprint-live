// 自己写气泡样式：每个属性收什么值。先拆成记号，再按记号重新拼出来，原文一个字符都不直接用。
// 函数只认名单里的，所以 url()、image-set()、src()、cross-fade()、expression() 之类不用一个个拦。
const NAMES = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent currentcolor').split(' '));
// 只收颜色变量。长度变量（如 --lv-r-pill 是 999px）混进阴影会绕过上限。
const COLOR_VAR = /^--lv-(?:surface(?:-a)?|sheet(?:-2)?|raise|ink(?:-2|-muted)?|on-accent|(?:accent|gold)(?:-ink|-soft)?|(?:highlight|border|danger|ok)(?:-soft)?|bubble-(?:me|ta)(?:-ink)?|veil|clear|focus)$/;
const STYLES = ['solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset', 'none'];
const GRADIENT = /^(?:repeating-)?(?:linear|radial|conic)-gradient$/;
const GRADIENT_WORDS = ['to', 'top', 'bottom', 'left', 'right', 'center', 'at', 'from', 'circle', 'ellipse', 'closest-side', 'closest-corner', 'farthest-side', 'farthest-corner'];

const fail = why => { throw new Error(why); };

/** 拆成记号树。认不出的字符直接拒。 */
export function parseValue(source) {
    let i = 0;
    const text = source.toLowerCase();
    const read = depth => {
        if (depth > 4) fail('括号套得太深');
        const out = [];
        while (i < text.length) {
            const rest = text.slice(i);
            let m;
            if ((m = /^\s+/.exec(rest))) { i += m[0].length; continue; }
            if (rest[0] === ')') { if (!depth) fail('括号没配对'); i++; return out; }
            if (rest[0] === ',' || rest[0] === '/') { out.push({ t: rest[0] }); i++; continue; }
            if ((m = /^[+-](?=\s)/.exec(rest))) { out.push({ t: 'op', v: m[0] }); i++; continue; }
            if ((m = /^#([0-9a-f]+)(?![\w-])/.exec(rest)) && [3, 4, 6, 8].includes(m[1].length)) { out.push({ t: 'hex', v: m[0] }); i += m[0].length; continue; }
            if ((m = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))([a-z]+|%)?(?![\w.%#(])/.exec(rest))) { out.push({ t: 'num', v: Number(m[1]), u: m[2] ?? '' }); i += m[0].length; continue; }
            if ((m = /^-{0,2}[a-z][a-z0-9-]*/.exec(rest))) {
                i += m[0].length;
                if (text[i] === '(') { i++; out.push({ t: 'fn', v: m[0], args: read(depth + 1) }); } else out.push({ t: 'id', v: m[0] });
                continue;
            }
            fail(`看不懂「${rest[0]}」`);
        }
        if (depth) fail('括号没配对');
        return out;
    };
    return read(0);
}
export const writeValue = nodes => nodes.map(n => (n.t === 'num' ? n.v + n.u : n.t === 'fn' ? `${n.v}(${writeValue(n.args)})` : n.v ?? n.t)).join(' ').replace(/ ,/g, ',');

const split = nodes => nodes.reduce((out, n) => { if (n.t === ',') out.push([]); else out.at(-1).push(n); return out; }, [[]]);
const isVar = (n, names) => n?.t === 'fn' && n.v === 'var' && n.args.length === 1 && n.args[0].t === 'id' && names.test(n.args[0].v);
function isColor(n) {
    if (!n) return false;
    if (n.t === 'hex' || (n.t === 'id' && NAMES.has(n.v)) || isVar(n, COLOR_VAR)) return true;
    if (n.t !== 'fn') return false;
    if (/^(?:rgb|hsl)a?$/.test(n.v)) return n.args.length >= 3 && n.args.every(a => a.t === ',' || a.t === '/' || (a.t === 'num' && ['', '%', 'deg'].includes(a.u)));
    if (n.v !== 'color-mix') return false;
    const [space, ...colors] = split(n.args);
    return space.length === 2 && space[0].v === 'in' && ['srgb', 'oklab', 'oklch', 'hsl', 'lab', 'lch'].includes(space[1].v) && colors.length === 2
        && colors.every(c => isColor(c[0]) && (c.length === 1 || (c.length === 2 && c[1].t === 'num' && c[1].u === '%')));
}
const color = n => isColor(n) || fail(n?.t === 'fn' && !['rgb', 'rgba', 'hsl', 'hsla'].includes(n.v) ? (n.v === 'var' ? '变量只收 --lv- 开头的颜色' : `不收 ${n.v}()`) : '颜色写得不对');
const PX = { px: 1, em: 16, rem: 16 };
/** 长度：px / em / rem，换算成 px 后卡上下限；pct 给出百分比上限。 */
function length(n, { min = 0, max, pct = 0 }) {
    if (n?.t !== 'num') return fail(n?.t === 'fn' ? `不收 ${n.v}()` : '这里要写长度，例如 8px');
    if (n.u === '%') return (pct && n.v >= 0 && n.v <= pct) || fail(pct ? `百分比最多 ${pct}%` : '这里不收百分比');
    if (!(n.u in PX) && n.v !== 0) return fail(n.u ? `不收单位 ${n.u}` : '数字后面要带 px');
    const px = n.v * (PX[n.u] ?? 1);
    return (px >= min && px <= max) || fail(px < min ? (min === 0 ? '不能是负数' : `最小 ${min}px`) : `最多 ${max}px`);
}
const count = (nodes, lo, hi) => (nodes.length >= lo && nodes.length <= hi) || fail('值的个数不对');
const word = list => nodes => (nodes.length === 1 && nodes[0].t === 'id' && list.includes(nodes[0].v)) || fail(`只收 ${list.join('、')}`);
const lengths = (hi, limit) => nodes => { count(nodes, 1, hi); nodes.forEach(n => length(n, limit)); };
const colors = hi => nodes => { count(nodes, 1, hi); nodes.forEach(color); };
const number = (min, max) => nodes => (nodes.length === 1 && nodes[0].t === 'num' && !nodes[0].u && nodes[0].v >= min && nodes[0].v <= max) || fail(`只收 ${min} 到 ${max}`);

function gradient(n) {
    if (n.t !== 'fn' || !GRADIENT.test(n.v)) return fail(n.t === 'fn' ? `不收 ${n.v}()` : '这里只收颜色和渐变');
    for (const a of n.args) {
        if (a.t === ',' || isColor(a)) continue;
        if (a.t === 'id' && GRADIENT_WORDS.includes(a.v)) continue;
        if (a.t === 'num' && ['px', 'em', '%', 'deg', 'turn'].includes(a.u) || a.v === 0) continue;
        color(a);
    }
    return true;
}
function background(nodes) {
    const layers = split(nodes);
    count(layers, 1, 6);
    layers.forEach((layer, i) => { count(layer, 1, 1); if (!(i === layers.length - 1 && isColor(layer[0])) && layer[0].v !== 'none') gradient(layer[0]); });
}
function border(nodes) {
    count(nodes, 1, 3);
    let widths = 0, styles = 0, tints = 0;
    for (const n of nodes) {
        if (n.t === 'num') { widths++; length(n, { max: 8 }); } else if (n.t === 'id' && STYLES.includes(n.v)) styles++; else { tints++; color(n); }
    }
    if (widths > 1 || styles > 1 || tints > 1) fail('粗细、线型、颜色各写一个');
}
const shadow = ({ layers, offset, blur, spread }) => nodes => {
    if (nodes.length === 1 && nodes[0].v === 'none') return;
    const list = split(nodes);
    count(list, 1, layers);
    for (const layer of list) {
        const nums = layer.filter(n => n.t === 'num'), rest = layer.filter(n => n.t !== 'num' && !(spread != null && n.t === 'id' && n.v === 'inset'));
        count(nums, 2, spread == null ? 3 : 4);
        count(rest, 0, 1);
        rest.forEach(color);
        nums.forEach((n, i) => length(n, i < 2 ? { min: -offset, max: offset } : i === 2 ? { max: blur } : { min: -spread, max: spread }));
    }
};
function radius(nodes) {
    const sides = nodes.reduce((out, n) => { if (n.t === '/') out.push([]); else out.at(-1).push(n); return out; }, [[]]);
    count(sides, 1, 2);
    for (const side of sides) { count(side, 1, 4); side.forEach(n => isVar(n, /^--lv-r-(?:s|m|l|pill)$/) || length(n, { max: 60, pct: 50 })); }
}
/** 剪形状：px、百分比，或 calc(100% - 12px) 这一种算式。 */
function point(n) {
    if (n.t !== 'fn') return length(n, { max: 400, pct: 100 });
    const [a, op, b] = n.args;
    return (n.v === 'calc' && n.args.length === 3 && a.t === 'num' && a.u === '%' && op.t === 'op' && b.t === 'num' && b.u === 'px' && a.v >= 0 && a.v <= 100 && b.v >= 0 && b.v <= 200) || fail(n.v === 'calc' ? 'calc 只收「100% - 12px」这样的' : `不收 ${n.v}()`);
}
function clip(nodes) {
    count(nodes, 1, 1);
    const [n] = nodes;
    if (n.v === 'none' && n.t === 'id') return;
    if (n.t !== 'fn') fail('只收 inset、circle、ellipse、polygon');
    if (n.v === 'polygon') { const points = split(n.args); count(points, 3, 24); points.forEach(p => { count(p, 2, 2); p.forEach(point); }); return; }
    if (n.v === 'inset') { count(n.args, 1, 4); n.args.forEach(a => length(a, { max: 40, pct: 40 })); return; }
    if (n.v !== 'circle' && n.v !== 'ellipse') fail(`不收 ${n.v}()`);
    const at = n.args.findIndex(a => a.v === 'at'), size = at < 0 ? n.args : n.args.slice(0, at), pos = at < 0 ? [] : n.args.slice(at + 1);
    count(size, 0, n.v === 'circle' ? 1 : 2);
    size.forEach(point);
    if (at >= 0) { count(pos, 1, 2); pos.forEach(a => (a.t === 'id' && ['center', 'top', 'bottom', 'left', 'right'].includes(a.v)) || point(a)); }
}
const tile = nodes => split(nodes).forEach(p => { count(p, 1, 2); p.forEach(n => (n.t === 'id' && ['auto', 'cover', 'contain', 'center', 'top', 'bottom', 'left', 'right'].includes(n.v)) || length(n, { max: 400, pct: 400 })); });

const SIDES = ['top', 'right', 'bottom', 'left'];
const each = (names, make) => Object.fromEntries(names.map(name => [name, make]));
/** 收哪些属性。没列的一律不收。 */
export const PROPS = Object.freeze(Object.assign(Object.create(null), {
    color: colors(1), 'background-color': colors(1), background, 'background-image': background,
    'background-size': tile, 'background-position': tile, 'background-repeat': word(['repeat', 'repeat-x', 'repeat-y', 'no-repeat', 'round', 'space']),
    border, 'border-width': lengths(4, { max: 8 }), 'border-color': colors(4),
    'border-style': nodes => { count(nodes, 1, 4); nodes.forEach(n => word(STYLES)([n])); },
    ...each(SIDES.map(s => `border-${s}`), border),
    ...each(SIDES.map(s => `border-${s}-color`), colors(1)),
    ...each(SIDES.map(s => `border-${s}-width`), lengths(1, { max: 8 })),
    ...each(SIDES.map(s => `border-${s}-style`), word(STYLES)),
    'border-radius': radius,
    ...each(['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(s => `border-${s}-radius`), nodes => { count(nodes, 1, 2); radius(nodes); }),
    'box-shadow': shadow({ layers: 4, offset: 12, blur: 24, spread: 6 }), 'text-shadow': shadow({ layers: 3, offset: 6, blur: 12 }),
    padding: lengths(4, { max: 24 }), ...each(SIDES.map(s => `padding-${s}`), lengths(1, { max: 24 })),
    'font-weight': nodes => { if (nodes[0]?.t === 'id') word(['normal', 'bold'])(nodes); else number(100, 900)(nodes); },
    'font-style': word(['normal', 'italic']), 'letter-spacing': lengths(1, { min: -1, max: 6 }),
    'line-height': number(1, 2.4), opacity: number(.3, 1), 'clip-path': clip,
}));
