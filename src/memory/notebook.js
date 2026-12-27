import { knownMessage } from '../core/bond/state.js';
// 私聊记忆只挂在线程上。联系人跨档共享的只有用户主动设置的人设覆盖。
import { makeId } from '../storage/basics.js';
import { keywordScores } from './notebook-ranking.js';
export { RECALL_LIMIT, noteLines, rankNotes, wholeBook } from './notebook-ranking.js';

/** 自动记事：没动过开关就算开，只有自己关掉（存成 false）才停。 */
export const notesOn = thread => thread?.autoNotes !== false;

export const categories = ['喜好', '忌讳', '经历', '家人朋友', '工作学习', '约定与承诺', '身体与作息', '情绪雷点', '其它'];
const clean = value => String(value ?? '').trim();
const canon = value => clean(value).normalize('NFKC').toLowerCase().replace(/\s+|[。.!！]+$/gu, '');
export const personaOf = (user, contact, tavern) => clean(contact?.userPersona) || clean(user?.persona) || clean(tavern);

/** 小本本的一行：「小本本+」记上或更新，「小本本-」划掉。 */
export function noteFrom({ keyword, body }) {
    if (keyword !== '小本本+' && keyword !== '小本本-') return null;
    const note = parseNote(body);
    return note && keyword === '小本本-' ? { ...note, remove: true } : note;
}

export function parseNote(line) {
    const fields = line.split(/[｜|]/).map(clean);
    const weight = fields.length === 3 && /^(?:重要度\s*)?[1-5]$/.test(fields[1]) ? Number(fields.splice(1, 1)[0].slice(-1)) : null;
    if (fields.length !== 2 || fields.some(s => !s || /[\[\]]/.test(s))) return null;
    const [category, text] = fields;
    if (category.length > 20 || text.length > 240) return null;
    return { category, text, ...(weight && { weight }) };
}

// 同类检索只提供候选。改写和作废都要求命中明确的主题或原事实，不能因语义相似误删。
const topic = text => canon(/^([^：:]{1,24})[：:]\s*\S/.exec(text)?.[1]);
const fact = text => canon(text).replace(/^(?:用户|本人|她|他|我)(?:本人)?/, '')
    .replace(/最喜欢|很喜欢|喜爱/g, '喜欢').replace(/平时|通常|一般|经常/g, '').replace(/[，,。！？!？]/g, '');
export function decideNote(notes, { category, text, remove }) {
    const candidates = notes.filter(n => n.category === category && !n.deleted);
    const scores = keywordScores(candidates, text);
    const key = remove ? topic(text) || canon(text) : topic(text);
    const nearest = candidates.map(n => {
        const exact = fact(n.text) === fact(text);
        const same = !!key && topic(n.text) === key;
        return { n, exact, same, score: (exact ? 4 : same ? 2 : 0) + scores.get(n.id) };
    }).sort((a, b) => b.score - a.score).slice(0, 3);
    const match = nearest.find(row => row.exact || row.same);
    // 作废的事实可能在跨轮小结中再次出现，自动抽取不能让它复活。手动恢复走独立入口。
    if (!match && notes.some(n => n.deleted && n.category === category && fact(n.text) === fact(text))) return { action: 'NOOP', retired: true };
    if (!match) return { action: remove ? 'NOOP' : 'ADD' };
    return { action: remove ? 'DELETE' : match.exact ? 'NOOP' : 'UPDATE', item: match.n };
}

export function invalidateNote(n, at, source) {
    n.deleted = true;
    n.deletedAt = at;
    n.deletedBy = source;
    n.pinned = false;
    delete n.embedding;
    delete n.model;
    delete n.embeddingUrl;
}

export function putNote(t, note, source, at) {
    const category = clean(note.category), text = clean(note.text);
    if (!category || !text || category.length > 20 || text.length > 240) throw Error('请填写分类与一句话');
    const list = t.notebook ??= [];
    const decision = decideNote(list, { category, text, remove: note.remove });
    const item = note.id ? list.find(n => n.id === note.id && !n.deleted) : decision.item;
    if (note.id && !item) throw Error('这条记录已删除');
    if (decision.item && decision.item !== item) throw Error('已有相同记录，请编辑原条目');
    if (decision.action === 'DELETE') { invalidateNote(item, at, source); return item; }
    if (decision.retired && source === 'story' && !note.remove && !note.id) throw Error('这条记忆已作废，请到检索诊断中恢复');
    if (!note.id && decision.action === 'NOOP') {
        // 同一条用户消息被回信和小结各抽一次，只算一份证据。
        if (item && item.source !== source && source !== 'story') {
            item.weight = Math.min(5, (item.weight ?? 1) + 1);
            item.source = source;
            item.at = at;
        }
        return item;
    }
    const weight = Math.max(1, Math.min(5, Math.round(Number(note.weight) || item?.weight || 1)));
    if (!item) {
        const entry = { id: makeId('note', at), category, text, source, at, weight };
        list.push(entry);
        return entry;
    }
    if (item.text !== text || item.category !== category) {
        const { history, embedding, model, embeddingUrl, ...old } = item;
        (item.history ??= []).push(old);
        delete item.embedding;
        delete item.model;
        delete item.embeddingUrl;
        Object.assign(item, { category, text, source, at });
    }
    item.weight = weight;
    return item;
}

export function setRelation(t, value, at, reason = '', manual = false) {
    const text = clean(value), prev = t.relationNow ?? {};
    if (!manual && (prev.locked || !text || /^(无|不变|未变|无变化|无变动|同上)[。！]?$/.test(text))) return;
    if (!manual && /^(无|无变化|未变|不变|未确认|无依据)[。！]?$/.test(clean(reason))) return;
    if (manual ? clean(prev.text) === text : canon(prev.text) === canon(text)) return;
    const history = prev.history ?? [];
    if (prev.text) history.push({ text: prev.text, at, reason });
    t.relationNow = { ...prev, text, history, at };
}

export function highlights(t) {
    return (t?.notebook ?? []).filter(n => !n.deleted && (n.pinned || n.weight >= 3))
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.weight - a.weight || b.at - a.at)
        .slice(0, 5).map(n => n.text.slice(0, 70)).join('；');
}
export function knownText(t) {
    const card = t?.knowsUser;
    return [card?.text, card?.locked ? card.frozen : highlights(t)].filter(Boolean).join('\n');
}

export function recentQuery(t, batch = []) {
    return (t?.hotMessages ?? []).filter(m => knownMessage(m) && m.kind !== 'retracted' && (batch.includes(m.id) || !['failed', 'pending'].includes(m.deliveryState)))
        .map(m => m.text || m.desc || m.vision?.caption).filter(Boolean).slice(-5).join('\n').slice(-1000);
}
export async function memoryWork(bus, kind, work) {
    const id = Symbol(kind);
    bus?.emit?.('memory:busy', { id, kind });
    try { return await work(); }
    finally { bus?.emit?.('memory:busy', { id }); }
}
