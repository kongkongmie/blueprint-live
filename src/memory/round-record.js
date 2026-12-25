// 「这一轮」：回信时带了多少 token、想起了哪几件事。只记数字和记忆的短句，不存整段提示词。
import { estimateTokens } from './request.js';
import { RECALL_LIMIT } from './notebook-ranking.js';

export const MAX_ROUNDS = 40;
const WHOLE_TITLE = '小本本';
export const ROUND_PARTS = { persona: '人设与设定', memory: '记忆与近况', chat: '聊天记录', rules: '规则与格式', preset: '骨架（头与尾）', image: '图片' };

const cut = (text, n) => { const chars = [...String(text ?? '').replace(/\s+/g, ' ').trim()]; return chars.length > n ? chars.slice(0, n).join('') + '…' : chars.join(''); };
const count = value => (Number.isSafeInteger(value) && value > 0 ? value : 0);

const PART = { 头尾: 'preset', 聊天记录: 'chat', 最新输入: 'chat', '记忆 · 正文': 'memory', '记忆 · 手机': 'memory', '记忆 · 我和 TA': 'memory', '记忆 · 设定卡': 'persona', 档案: 'persona' };
const PERSONA = new Set(['user_persona', 'brain_names', 'brain_owner', 'brain_persona', 'brain_custom']);

function place(block) {
    return { part: PERSONA.has(block.id) ? 'persona' : PART[block.group] ?? 'rules', tokens: block.tokens, title: block.title, count: block.count };
}

/** meta：提示词装配的 meta；notebook：那一刻的小本本；usage：线路真的报了用量才有。 */
export function buildRoundRecord({ id, at, meta, notebook = [], usage, reply = '' }) {
    if (!meta?.blocks) return null;
    const parts = {};
    const extra = [];
    for (const block of meta.blocks) {
        if (block.empty) continue;
        const { part, tokens, title, count: n } = place(block);
        if (!tokens) continue;
        parts[part] = (parts[part] ?? 0) + tokens;
        if (part === 'memory' && title && block.id !== 'notebook_recall') extra.push([title, n || 1]);
    }
    if (meta.imageTokens) parts.image = meta.imageTokens;
    const input = count(usage?.input), output = count(usage?.output);
    const used = (meta.recallIds ?? []).map(key => notebook.find(note => note.id === key)).filter(Boolean);
    // 整本带的时候条数多，只记个数，免得四十轮各抄一份。
    if (used.length > RECALL_LIMIT) extra.unshift([WHOLE_TITLE, used.length]);
    const recall = (used.length > RECALL_LIMIT ? [] : used)
        .map(note => ({ id: note.id, category: note.category, text: cut(note.text, 80), ...(note.pinned && { pinned: true }) }));
    return {
        id, at, tokens: meta.tokens ?? Object.values(parts).reduce((a, b) => a + b, 0), reply: estimateTokens(reply),
        ...(input && { input }), ...(output && { output }), parts, recall, ...(extra.length && { extra }),
    };
}

export function keepRound(thread, record) {
    if (!record) return;
    thread.rounds = [...(thread.rounds ?? []).filter(row => row.id !== record.id), record].slice(-MAX_ROUNDS);
}

/** 给界面的样子：优先用线路报的真实用量，没有就说「约」。 */
export function describeRound(record) {
    const total = Object.values(record.parts).reduce((a, b) => a + b, 0) || 1;
    return {
        id: record.id, at: record.at, exact: !!record.input, input: record.input ?? record.tokens, exactOutput: !!record.output, output: record.output ?? record.reply,
        parts: Object.keys(ROUND_PARTS).filter(key => record.parts[key]).map(key => ({ key, title: ROUND_PARTS[key], tokens: record.parts[key], share: record.parts[key] / total })),
        recall: record.recall, whole: record.extra?.find(([title]) => title === WHOLE_TITLE)?.[1] ?? 0, extra: (record.extra ?? []).map(([title, n]) => ({ title, count: n })),
    };
}
