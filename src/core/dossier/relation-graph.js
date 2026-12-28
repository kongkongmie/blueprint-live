// 人物关系 ↔ mermaid。界面画图（src/ui/mermaid-lite.js）和提示词用同一份源码。
// 写出去：编号由程序给，名字只当文字，写什么符号都不会断。读回来：模型写歪了也尽量读懂。
import { nameKey, relationRows } from './schema.js';

const WIDE = { '"': '＂', '|': '｜', ';': '；', '<': '＜', '>': '＞', '`': '｀' };
const label = value => String(value ?? '').replace(/\s+/g, ' ').replace(/["|;<>`]/g, mark => WIDE[mark]).trim();

export function relationGraph(relations) {
    const ids = new Map(), nodes = [], edges = [];
    const node = name => {
        const key = nameKey(name);
        if (!ids.has(key)) {
            ids.set(key, `P${ids.size + 1}`);
            nodes.push(`${ids.get(key)}["${label(name)}"]`);
        }
        return ids.get(key);
    };
    for (const row of relationRows(relations)) {
        const from = node(row.a), to = node(row.b), text = label(row.label);
        edges.push(`${from} ${row.dashed ? '-.->' : '-->'}${text ? `|${text}|` : ''} ${to}`);
    }
    return edges.length ? ['graph LR', ...nodes, ...edges].join('\n') : '';
}

// 前面几种是完整的箭头，最后一种把字夹在中间：-- 字 -->、-. 字 .->、== 字 ==>
const PLAIN = /^(<)?(-{2,}>|-{3,}|-\.+->?|={2,}>|={3,}|->)/;
const MIDDLE = /^(<)?(--|-\.|==)\s*([^|]*?)\s*(-{2,}>?|\.+->?|={2,}>?|->)/;
const ends = text => /^\s*(?::::[\w-]+)?\s*(?:$|&)/.test(text) || PLAIN.test(text.trimStart()) || MIDDLE.test(text.trimStart());
const CLOSE = { '[': ']', '(': ')', '{': '}', '/': '/', '\\': '\\' };
const clean = text => String(text ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/#quot;/g, '"').replace(/\s+/g, ' ').trim().replace(/^["“'`*]+|["”'`*]+$/g, '').trim();

function readNode(source) {
    let i = 0;
    const text = source.trimStart();
    while (i < text.length && !'[({|&'.includes(text[i]) && !PLAIN.test(text.slice(i)) && !MIDDLE.test(text.slice(i))) i++;
    const id = clean(text.slice(0, i).replace(/:::[\w-]+\s*$/, ''));
    const open = /^(?:\[\[|\[\(|\(\(\(?|\(\[|\{\{|\[[/\\](?=.*[/\\]\])|[[({])/.exec(text.slice(i))?.[0];
    if (!open) return id ? { id, name: '', rest: text.slice(i) } : null;
    const close = [...open].reverse().map(mark => CLOSE[mark]).join(''), body = text.slice(i + open.length);
    // 名字里自己带括号时，认后面接着箭头或行尾的那个收尾
    let at = body.indexOf(close);
    while (at >= 0 && !ends(body.slice(at + close.length))) at = body.indexOf(close, at + 1);
    if (at < 0) at = body.indexOf(close);
    if (at < 0) return null;
    const name = clean(body.slice(0, at));
    return { id: id || name, name, rest: body.slice(at + close.length).replace(/^\s*:::[\w-]+/, '') };
}

/** A & B 这样并排写的，一次读完。 */
function readNodes(source) {
    const nodes = [];
    let rest = source;
    while (true) {
        const node = readNode(rest);
        if (!node) return nodes.length ? { nodes, rest } : null;
        nodes.push(node);
        rest = node.rest.trimStart();
        if (!rest.startsWith('&')) return { nodes, rest };
        rest = rest.slice(1);
    }
}

function readArrow(source) {
    const plain = PLAIN.exec(source), middle = plain ? null : MIDDLE.exec(source), hit = plain ?? middle;
    if (!hit) return null;
    let rest = source.slice(hit[0].length).trimStart(), text = middle ? middle[3] : '';
    const piped = /^\|([^|]*)\|/.exec(rest);
    if (piped) { text ||= piped[1]; rest = rest.slice(piped[0].length); }
    return { both: !!hit[1], dashed: hit[2].startsWith('-.'), label: clean(text), rest };
}

const SKIP = /^(?:%%|subgraph\b|end$|style\b|classDef\b|class\b|linkStyle\b|click\b|direction\b|```|~~~|mermaid$)/i;

/** 读模型写的 mermaid，返回 [{ a, b, label, dashed }]。读不懂的行跳过。 */
export function parseGraph(source) {
    const names = new Map(), edges = [];
    const lines = String(source ?? '').replace(/｜/g, '|').replace(/[—－]+[>＞]|→/g, '-->')
        // 分号隔开两句；引号和竖线里的是原文
        .replace(/"[^"\r\n]*"|\|[^|\r\n]*\||[;；]/g, part => /^[;；]$/.test(part) ? '\n' : part).split(/\r?\n/);
    for (const raw of lines) {
        const line = raw.trim().replace(/^(?:[-*•]|\d+[.、])\s+(?=\S)/, '').replace(/^(?:graph|flowchart)\s+(?:LR|RL|TD|TB|BT)\b\s*/i, '');
        if (!line || SKIP.test(line)) continue;
        let left = readNodes(line);
        const keep = part => { for (const node of part.nodes) if (node.name) names.set(node.id, node.name); };
        if (left) keep(left);
        while (left?.rest) {
            const arrow = readArrow(left.rest), right = arrow && readNodes(arrow.rest);
            if (!right) break;
            const last = right.nodes.at(-1), tail = !arrow.label && !last.name && /^(.+?)\s*[:：]\s*(.+)$/.exec(last.id);
            if (tail) { last.id = tail[1]; arrow.label = clean(tail[2]); } // A --> B：字
            keep(right);
            for (const a of left.nodes) for (const b of right.nodes) {
                edges.push({ a: a.id, b: b.id, label: arrow.label, dashed: arrow.dashed });
                if (arrow.both) edges.push({ a: b.id, b: a.id, label: arrow.label, dashed: arrow.dashed });
            }
            left = right;
        }
    }
    return relationRows(edges.map(edge => ({ ...edge, a: names.get(edge.a) ?? edge.a, b: names.get(edge.b) ?? edge.b })));
}
