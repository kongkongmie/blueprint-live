// 世界观正文按「词条：内容」拆开，好按词条名合并。没有词条名的行跟着上一条走，拼回去和原文一样。
import { nameKey, worldRows } from './schema.js';

const HEAD = /^\s*(?:[-*•·]\s*)?([^\s：:，。；、！？,;!?][^：:\n，。；！？;!?]{0,23}?)\s*[：:]\s*(.*)$/;

export function splitWorld(value) {
    const rows = [];
    for (const raw of String(value ?? '').split('\n')) {
        const head = HEAD.exec(raw);
        if (head) rows.push({ key: head[1].trim(), text: head[2], raw });
        else if (rows.length) { rows.at(-1).raw += '\n' + raw; rows.at(-1).text += '\n' + raw; }
        else rows.push({ key: '', text: raw, raw });
    }
    return rows.map(row => ({ ...row, text: row.text.trim() }));
}

/**
 * 网里各张卡的世界观叠上本开局增补。cards = [{ name, world }]。
 * 增补里有的词条，原地换成增补的；几张卡写了同名词条又不一样，都留，后面的标上是哪张卡。
 */
export function mergeWorld(cards, extra) {
    const add = new Map(worldRows(extra).map(row => [nameKey(row.key), `${row.key}：${row.text}`]));
    const used = new Set(), seen = new Map(), out = [];
    for (const card of cards) for (const { key, text, raw } of splitWorld(card.world)) {
        const id = nameKey(key);
        if (id && add.has(id)) {
            if (!used.has(id)) out.push(add.get(id));
            used.add(id);
        } else if (!id || !seen.has(id) || seen.get(id).card === card) {
            if (id && !seen.has(id)) seen.set(id, { card, text });
            out.push(raw);
        } else if (seen.get(id).text !== text) out.push(`${key}（${card.name || '另一张卡'}）：${text}`);
    }
    return [...out, ...[...add].filter(([id]) => !used.has(id)).map(([, value]) => value)].join('\n').trim();
}
