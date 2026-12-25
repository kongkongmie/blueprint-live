// 只解释关系图语法。标识符仅用于查表，不作为 SVG 属性或 DOM id。
const arrows = { solid: '-->', dashed: '-.->', both: '<-->', thick: '==>', line: '---' };
const shapes = { '[': ['rect', ']'], '(': ['round', ')'], '((': ['circle', '))'], '{': ['diamond', '}'] };
const unwrap = code => String(code ?? '').trim().replace(/^```(?:mermaid)?\s*/i, '').replace(/\s*```$/, '').trim();
const xml = s => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

function readNode(s) {
    const m = /^([\p{L}\p{N}_]+(?:-(?![-.>])[\p{L}\p{N}_]+)*)\s*(\(\(|[\[({])?/u.exec(s);
    if (!m) return;
    const [, id, open] = m;
    let rest = s.slice(m[0].length);
    if (!open) return { node: { id, label: id, shape: 'rect' }, rest, explicit: false };
    const [shape, close] = shapes[open];
    const quote = rest.startsWith('"') ? '"' : '';
    const end = rest.indexOf(quote + close, quote.length);
    if (end < 0) return;
    const label = rest.slice(quote.length, end).trim() || id;
    rest = rest.slice(end + close.length + quote.length).trimStart();
    return { node: { id, label, shape }, rest, explicit: true };
}

export function parseMermaidGraph(code) {
    const nodes = new Map(), edges = [];
    let dir = 'LR', declared = false;
    const add = item => {
        if (item.explicit || !nodes.has(item.node.id)) nodes.set(item.node.id, item.node);
    };
    // 分号可分隔声明，但引号内的标点是节点原文。
    const lines = unwrap(code).replace(/"[^"\r\n]*"|;/g, part => part === ';' ? '\n' : part);
    for (const raw of lines.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || /^(%%|subgraph\b|end$)/i.test(line)) continue;
        const header = /^(?:graph|flowchart)\s+(LR|TD|TB)$/i.exec(line);
        if (header) { declared = true; dir = header[1].toUpperCase() === 'LR' ? 'LR' : 'TD'; continue; }
        let left = readNode(line);
        if (!left) continue;
        if (!left.rest && (declared || left.explicit || /^[\p{L}\d_]$/u.test(line) || /\p{Script=Han}/u.test(line))) add(left);
        while (left.rest) {
            const arrow = /^(<-->|-\.->|==>|-->|---)\s*(?:\|([^|]*)\|\s*)?/.exec(left.rest);
            const m = arrow || /^(--)\s+(.+?)\s+-->\s*/.exec(left.rest);
            if (!m) break;
            const right = readNode(left.rest.slice(m[0].length));
            if (!right) break;
            const style = Object.keys(arrows).find(k => arrows[k] === m[1]) || 'solid';
            add(left); add(right);
            edges.push({ from: left.node.id, to: right.node.id, style, label: m[2]?.trim() || '' });
            left = right;
        }
    }
    return { dir, nodes: [...nodes.values()], edges };
}

export function appendMermaidRelation(code, { from, label = '', to, style = 'solid' } = {}) {
    const clean = s => String(s ?? '').replace(/[\r\n\t]/g, ' ').replace(/["|;<>]/g, c => ({ '"': '＂', '|': '｜', ';': '；', '<': '＜', '>': '＞' })[c]).trim();
    if (!clean(from) || !clean(to)) return String(code ?? '');
    const src = unwrap(code) || 'graph LR';
    const { nodes } = parseMermaidGraph(src);
    const ref = name => {
        const text = clean(name);
        const match = nodes.find(n => n.label === text) || nodes.find(n => n.id === text);
        if (match) return match.id;
        let i = nodes.length + 1;
        while (nodes.some(n => n.id === `N${i}`)) i++;
        const id = `N${i}`;
        nodes.push({ id, label: text });
        return `${id}["${text}"]`;
    };
    const arrow = Object.hasOwn(arrows, style) ? arrows[style] : style === 'bidirectional' ? '<-->' : '-->';
    return `${src}\n${ref(from)} ${arrow}${clean(label) ? `|${clean(label)}|` : ''} ${ref(to)}`;
}

// 拓扑分层。环内无入度为零的点时，按源文件顺序断环，仍保留回边。
function layersOf(nodes, edges) {
    const pending = new Set(nodes.map(n => n.id));
    const layers = [];
    while (pending.size) {
        const blocked = new Set(edges.filter(e => pending.has(e.from)).map(e => e.to));
        const layer = [...pending].filter(id => !blocked.has(id));
        if (!layer.length) layer.push(pending.values().next().value);
        layer.forEach(id => pending.delete(id));
        layers.push(layer);
    }
    return layers;
}

let sequence = 0;
const shorten = (s, n) => [...s].length > n ? [...s].slice(0, n - 1).join('') + '…' : s;
const ink = 'var(--lv-ink)', paper = 'var(--lv-paper)', accent = 'var(--lv-accent)';
function drawNode({ x, y, w, h, label, shape }) {
    const a = w / 2, b = h / 2;
    const outline = shape === 'diamond' ? `<path d="M0 ${-b} L${a} 0 0 ${b} ${-a} 0 Z"/>`
        : shape === 'circle' ? `<circle r="${b}"/>`
        : `<rect x="${-a}" y="${-b}" width="${w}" height="${h}" rx="${shape === 'round' ? b : 6}"/>`;
    return `<g transform="translate(${x} ${y})" stroke="${accent}" fill="${paper}"><title>${xml(label)}</title>${outline}<text y="4.5" stroke="none" fill="${ink}">${xml(shorten(label, 8))}</text></g>`;
}

export function renderMermaidSVG(code, { compact = false } = {}) {
    const { dir, nodes, edges } = parseMermaidGraph(code);
    const counts = { nodeCount: nodes.length, edgeCount: edges.length };
    if (!nodes.length || nodes.length > 100 || edges.length > 300) {
        const hint = nodes.length ? '关系太多，请分成几张小图。' : '暂时没有可预览的关系。点编辑添加人物，或检查连线写法。';
        return { ...counts, ok: false, svg: '', html: `<div class="lv-mermaid-empty">${hint}</div>` };
    }
    const lr = dir === 'LR', layers = layersOf(nodes, edges);
    const places = new Map(nodes.map(n => {
        const size = Math.max(60, [...shorten(n.label, 8)].length * 14 + 24);
        const circle = n.shape === 'circle', diamond = n.shape === 'diamond';
        return [n.id, { ...n, w: diamond ? size * 1.6 : size, h: circle ? size : diamond ? 64 : 40 }];
    }));
    const widest = Math.max(...[...places.values()].map(n => n.w));
    const tallest = Math.max(...[...places.values()].map(n => n.h));
    const labelWidth = e => [...shorten(e.label, 8)].length * 12 + 14;
    const gap = Math.max(46, ...edges.map(e => labelWidth(e) + 24));
    const dx = lr ? widest + gap : Math.max(widest + 24, gap), dy = tallest + (lr ? 26 : 62);
    const breadth = Math.max(...layers.map(l => l.length));
    // 跨层、回程和重复连线走外侧，防止关系标签正好被中间节点遮住。
    const depths = new Map(layers.flatMap((layer, i) => layer.map(id => [id, i])));
    const seen = new Set(), lanes = new Map();
    let margin = 0;
    for (const e of edges) {
        const key = e.from + ':' + e.to;
        if (e.from !== e.to && (depths.get(e.to) - depths.get(e.from) !== 1 || seen.has(key))) {
            const step = lr ? 30 : labelWidth(e) + 10;
            lanes.set(e, margin + step / 2);
            margin += step;
        }
        seen.add(key);
    }
    const pad = edges.some(e => e.from === e.to) ? 80 : 12;
    const width = ((lr ? layers.length : breadth) - 1) * dx + Math.max(widest, lr ? 0 : gap) + pad * 2;
    const height = ((lr ? breadth : layers.length) - 1) * dy + tallest + pad * 2;
    const viewWidth = width + (lr ? 0 : margin), viewHeight = height + (lr ? margin : 0);
    layers.forEach((layer, depth) => layer.forEach((id, i) => {
        const cross = i - (layer.length - 1) / 2, main = depth - (layers.length - 1) / 2;
        Object.assign(places.get(id), { x: width / 2 + dx * (lr ? main : cross), y: height / 2 + dy * (lr ? cross : main) });
    }));
    const marker = `lv-mermaid-arrow-${++sequence}`;
    const paths = [], labels = [];
    for (const e of edges) {
        const a = places.get(e.from), b = places.get(e.to);
        const sign = Math.sign(lr ? b.x - a.x : b.y - a.y);
        const x1 = a.x + (lr ? sign * a.w / 2 : 0), x2 = b.x - (lr ? sign * b.w / 2 : 0);
        const y1 = a.y + (lr ? 0 : sign * a.h / 2), y2 = b.y - (lr ? 0 : sign * b.h / 2);
        let x = (x1 + x2) / 2, y = (y1 + y2) / 2;
        let d = `M${x1} ${y1} C${lr ? x : x1} ${lr ? y1 : y} ${lr ? x : x2} ${lr ? y2 : y} ${x2} ${y2}`;
        if (lanes.has(e)) {
            const lane = lanes.get(e);
            if (lr) {
                y = height + lane;
                d = `M${x1} ${y1} h${sign * 11} V${y} H${x2 - sign * 11} V${y2} H${x2}`;
            } else {
                x = width + lane;
                d = `M${x1} ${y1} v${sign * 11} H${x} V${y2 - sign * 11} H${x2} V${y2}`;
            }
        } else if (a === b) {
            x += a.w / 2; y -= a.h / 2;
            d = `M${a.x} ${y} C${a.x} ${y - 60} ${x + 60} ${a.y} ${x} ${a.y}`;
            y -= 18;
        }
        const start = e.style === 'both' ? ` marker-start="url(#${marker})"` : '';
        const end = e.style === 'line' ? '' : ` marker-end="url(#${marker})"`;
        const dash = e.style === 'dashed' ? ' stroke-dasharray="5 4"' : '';
        paths.push(`<path d="${d}" stroke="${accent}" stroke-width="${e.style === 'thick' ? 3 : 1.5}" fill="none"${dash}${start}${end}/>`);
        if (e.label) {
            const w = labelWidth(e);
            labels.push(`<g transform="translate(${x} ${y})"><title>${xml(e.label)}</title><rect x="${-w / 2}" y="-11" rx="11" width="${w}" height="22" fill="${paper}" stroke="var(--lv-line)"/><text font-size="12" y="4" fill="var(--lv-muted)">${xml(shorten(e.label, 8))}</text></g>`);
        }
    }
    const svg = `<svg role="img" aria-label="人物关系图，${nodes.length} 人，${edges.length} 条关系" viewBox="0 0 ${viewWidth} ${viewHeight}" width="${Math.round(viewWidth * (compact ? .88 : 1))}" text-anchor="middle" font-size="14">`
        + `<defs><marker id="${marker}" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto-start-reverse"><path d="M0 0L8 4 0 8Z" fill="${accent}"/></marker></defs>`
        + paths.join('') + labels.join('') + [...places.values()].map(drawNode).join('') + '</svg>';
    return { ...counts, ok: true, svg, html: `<div class="lv-mermaid-graph" tabindex="0">${svg}</div>` };
}
