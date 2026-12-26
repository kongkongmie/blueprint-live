import { sectionBlocks, tokenize } from './output-protocol.js';
import { stripThinking } from './line-protocol.js';
// 角色卡设定卡组：纯函数（不碰存储 / 网络）。
// 负责：卡组归一化、人设原文照搬拼装、清洗提示词构造、清洗输出解析、给提示词装配用的 resolveContactProfile。
// 铁律：persona 卡默认「照搬原文」，不让模型改写人设用词；只有用户明确选「清洗」才走模型。
import { renderTemplate, resolvePrompt } from './prompts.js';
import { buildTask, estimateTokens } from './request.js';
import { parseCleanPlaces } from './story-places.js';
import { parsePeople } from './lore-people.js';

export const CARD_KINDS = ['persona', 'world', 'history', 'relations', 'lore_entry', 'custom'];
export const SOURCE_TYPES = ['char_desc', 'char_personality', 'char_scenario', 'char_first_mes', 'char_mes_example', 'lore', 'story_history', 'story_summary'];
export const MAX_CARDS = 80;
export const CLEAN_SECTIONS = Object.freeze({ persona: '人设', world: '世界观', history: '历史故事', relations: '关系图' });
export const cleanLoreRole = entry => entry.constant && !entry.disabled ? 'world' : 'ignore';
export const MAX_CONTENT = 60_000;

export { estimateTokens };

const isPlain = v => v && typeof v === 'object' && !Array.isArray(v);
const DEFAULT_TITLES = { persona: '人设', world: '轻量世界观', history: '历史故事', relations: '人物关系', lore_entry: '世界书条目', custom: '补充设定' };
const DEFAULT_IDS = { persona: 'card-persona', world: 'card-world', history: 'card-history', relations: 'card-relations' };

function hash36(text) {
    let h = 5381;
    for (const ch of String(text ?? '')) h = ((h << 5) + h + ch.codePointAt(0)) | 0;
    return (h >>> 0).toString(36);
}

/** 世界书条目卡的稳定 id：同一本书同一条目永远同一个 id。 */
export function loreCardId(book, uid) { return `card-lore-${hash36(`${book}\u0000${uid}`)}`; }

const HTML_TAG_RE = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/g;
const stripHtml = text => String(text ?? '').replace(HTML_TAG_RE, '');

/** Mermaid 源码清洗：去围栏、去 HTML、去行尾分号；没有任何箭头 = 空；缺图头则补 graph LR。 */
export function sanitizeMermaid(raw) {
    let text = String(raw ?? '').replace(/\r\n?/g, '\n');
    const fence = /```(?:mermaid)?[ \t]*\n?([\s\S]*?)(?:```|$)/i.exec(text);
    if (fence) text = fence[1];
    text = stripHtml(text)
        .split('\n').map(l => l.replace(/;+\s*$/, '').replace(/\s+$/, '')).filter(l => l.trim()).join('\n').trim();
    if (!/-->|-\.->|==>|---/.test(text)) return '';
    if (!/^\s*(graph|flowchart)\b/i.test(text)) text = `graph LR\n${text.split('\n').map(l => (/^\s/.test(l) ? l : `  ${l}`)).join('\n')}`;
    return text;
}

function normalizeSources(raw) {
    return (Array.isArray(raw) ? raw : []).filter(s => isPlain(s) && SOURCE_TYPES.includes(s.type)).map(s => {
        const out = { type: s.type };
        if (s.book !== undefined && s.book !== null) out.book = String(s.book);
        if (s.uid !== undefined && s.uid !== null) out.uid = String(s.uid);
        if (s.chatId != null) out.chatId = String(s.chatId);
        if (s.title !== undefined && s.title !== null) out.title = String(s.title);
        return out;
    });
}

function normalizeLoreRef(raw) {
    if (!isPlain(raw) || raw.book == null || raw.uid == null || String(raw.book) === '') return null;
    return {
        book: String(raw.book), uid: String(raw.uid),
        keys: (Array.isArray(raw.keys) ? raw.keys : []).map(String).filter(Boolean),
        constant: !!raw.constant,
    };
}

export function normalizeCard(raw, now = 0) {
    if (!isPlain(raw)) return null;
    const kind = CARD_KINDS.includes(raw.kind) ? raw.kind : 'custom';
    const loreRef = kind === 'lore_entry' ? normalizeLoreRef(raw.loreRef) : null;
    let id = String(raw.id ?? '').trim();
    if (!id) id = DEFAULT_IDS[kind] ?? (kind === 'lore_entry' && loreRef ? loreCardId(loreRef.book, loreRef.uid) : `card-custom-${hash36(`${raw.title}${raw.content}${now}`)}`);
    const isRel = kind === 'relations';
    let content = String(raw.content ?? '').slice(0, MAX_CONTENT);
    if (isRel) content = sanitizeMermaid(content);
    return {
        id, kind,
        title: String(raw.title ?? '').trim().slice(0, 60) || DEFAULT_TITLES[kind],
        content,
        format: isRel ? 'mermaid' : 'text',
        note: String(raw.note ?? '').slice(0, 2000),
        copyMode: raw.copyMode === 'cleaned' ? 'cleaned' : (raw.copyMode === 'verbatim' ? 'verbatim' : (kind === 'persona' || kind === 'lore_entry' ? 'verbatim' : 'cleaned')),
        enabled: raw.enabled !== false,
        sources: normalizeSources(raw.sources),
        ...(typeof raw.loreOriginal === 'string' && { loreOriginal: raw.loreOriginal.slice(0, MAX_CONTENT) }),
        loreRef,
        updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : now,
    };
}

function normalizeCleanedSource(raw) {
    if (!isPlain(raw)) return null;
    return {
        chatId: String(raw.chatId ?? ''), charName: String(raw.charName ?? ''),
        books: (Array.isArray(raw.books) ? raw.books : []).map(String).filter(Boolean),
        apiRoute: raw.apiRoute === 'subapi' ? 'subapi' : 'main',
        rawChars: Math.max(0, Math.trunc(Number(raw.rawChars) || 0)),
        outTokens: Math.max(0, Math.trunc(Number(raw.outTokens) || 0)),
    };
}

/** 卡组归一化：永远返回合法 deck（cards 可为空）。fallbackPersona 非空且卡组里没有人设卡时，补一张照搬的人设卡。 */
export function normalizeProfileDeck(raw, fallbackPersona = '') {
    const src = isPlain(raw) ? raw : {};
    const seen = new Set();
    const cards = [];
    for (const c of Array.isArray(src.cards) ? src.cards : []) {
        const card = normalizeCard(c, Number(src.cleanedAt) || 0);
        if (!card || seen.has(card.id)) continue;
        seen.add(card.id);
        cards.push(card);
        if (cards.length >= MAX_CARDS) break;
    }
    const fallback = String(fallbackPersona ?? '');
    if (fallback.trim() && !cards.some(c => c.kind === 'persona')) {
        cards.unshift(normalizeCard({ id: DEFAULT_IDS.persona, kind: 'persona', content: fallback, copyMode: 'verbatim' }, Number(src.cleanedAt) || 0));
    }
    const deck = { version: 1, cleanedAt: Math.max(0, Number(src.cleanedAt) || 0), cleanedSource: normalizeCleanedSource(src.cleanedSource), cards };
    if (src.cleanFailed === true) deck.cleanFailed = true;
    if (src.rawPersonaOnly === true) deck.rawPersonaOnly = true;
    const retry = src.cleanRetry;
    const missing = Object.keys(CLEAN_SECTIONS).filter(key => Array.isArray(retry?.missing) && retry.missing.includes(key));
    if (missing.length && isPlain(retry)) {
        deck.cleanRetry = {
            missing, chatId: String(retry.chatId ?? ''), apiRoute: retry.apiRoute === 'subapi' ? 'subapi' : 'main',
            personaMode: retry.personaMode === 'cleaned' ? 'cleaned' : 'verbatim',
            personaSources: normalizeSources(retry.personaSources), extractSources: normalizeSources(retry.extractSources),
        };
    }
    return deck;
}

export function estimateDeckStats(deck, rawChars = 0) {
    const cards = Array.isArray(deck?.cards) ? deck.cards : [];
    const enabled = cards.filter(c => c && c.enabled !== false);
    const text = enabled.map(c => `${c.content ?? ''}${c.kind === 'relations' && c.note ? `\n${c.note}` : ''}`);
    return {
        totalChars: text.reduce((n, t) => n + t.length, 0),
        totalTokens: text.reduce((n, t) => n + estimateTokens(t), 0),
        enabledCount: enabled.length,
        cardCount: cards.length,
        rawChars: Math.max(0, Math.trunc(Number(rawChars) || 0)),
    };
}

/**
 * 人设来源拼装。tidy=false（默认）：一字不改。单个来源直接原文；多个来源各以【来源标题】分隔。
 * tidy=true：只去明显 HTML 装饰标签与多余连续空行，不改写任何用词。
 */
export function assemblePersonaVerbatim(personaSources, { tidy = false } = {}) {
    const items = (Array.isArray(personaSources) ? personaSources : []).filter(s => String(s?.content ?? '').length > 0);
    const tidyText = t => stripHtml(t).replace(/\n{3,}/g, '\n\n').trim();
    const pieces = items.map(s => ({ title: String(s.title ?? s.label ?? '').trim(), text: tidy ? tidyText(String(s.content)) : String(s.content) }))
        .filter(p => p.text.length > 0);
    if (!pieces.length) return '';
    if (pieces.length === 1) return pieces[0].text;
    return pieces.map(p => (p.title ? `【${p.title}】\n${p.text}` : p.text)).join('\n\n');
}

const joinBlock = items => items.map(s => `【${String(s.title ?? s.label ?? '原料').trim() || '原料'}】\n${String(s.content ?? '').trim()}`).join('\n\n');

/**
 * 构造清洗请求。personaMode 非 'cleaned' 且没有任何提炼原料 = 零 LLM 请求（直接照搬人设卡落地）。
 * extractSources: [{ title, content }]（已解析好正文）。
 */
export function buildCleanPrompt({ userMemory = false, userPersona = '', charName = '', personaText = '', personaMode = 'verbatim', extractSources = [], extractFromPersona = false, settings = null, sections, roster = null } = {}) {
    const extracts = (Array.isArray(extractSources) ? extractSources : []).filter(s => String(s?.content ?? '').trim());
    const cleaning = sections ? sections.includes('persona') : personaMode === 'cleaned' && String(personaText ?? '').trim().length > 0;
    if ((!cleaning || sections) && extracts.length === 0 && !(extractFromPersona && String(personaText ?? '').trim())) return { skipLlm: true, messages: [] };
    const tpl = resolvePrompt('card_clean', settings);
    const selected = sections ?? ['world', 'history', 'relations', 'relations_note', 'voice'];
    const ids = [
        ...(cleaning ? ['card_clean_persona'] : []),
        ...selected.filter(key => key !== 'persona').map(key => 'clean_section_' + key),
        'card_clean_places',
        ...(roster == null ? [] : ['clean_section_people']),
        ...(userMemory ? ['clean_user_memory'] : []),
    ];
    const vars = {
        charName: String(charName ?? ''),
        personaBlock: String(personaText ?? '').trim()
            ? `【人设原文】\n${String(personaText).trim()}` : '',
        extractBlock: extracts.length ? joinBlock(extracts) : '（没有额外原料，只依据人设原文提炼）',
    };
    const pieces = ids.map(id => renderTemplate(resolvePrompt(id, settings).text, vars));
    vars.sections = pieces.join('\n\n');
    const others = roster ? '\n' + renderTemplate(resolvePrompt('clean_people_roster', settings).text, { entries: roster }) : '';
    const reference = userMemory && userPersona ? '\n' + renderTemplate(resolvePrompt('user_persona', settings).text, { content: userPersona }).replaceAll('<user>', '用户') : ''; // 这个场景不换名，别处都写「用户」
    const { messages, blocks } = buildTask(settings, 'clean', {
        source: () => (renderTemplate(tpl.user, vars) + others + reference).replace(/\n{3,}/g, '\n\n'),
        task: request => request('card_clean', vars),
    }, { charName: vars.charName });
    return { skipLlm: false, messages, blocks };
}

/** 解析清洗输出。warnings 里写明哪些区块缺失 / 被兜底。 */
export function parseCleanOutput(rawText, { personaMode = 'verbatim', truncated = false, sections } = {}) {
    const warnings = [];
    const blocks = sectionBlocks(tokenize(stripThinking(rawText), 'clean'), { truncated });
    const section = name => blocks.get(name)?.join('\n').trim() ?? '';
    const read = key => (!sections || sections.includes(key)) ? section(CLEAN_SECTIONS[key]) : '';
    const world = read('world');
    const history = read('history');
    const relBlock = read('relations');
    let relationsMermaid = '';
    if (relBlock) {
        relationsMermaid = sanitizeMermaid(relBlock);
        if (!relationsMermaid) warnings.push('关系图里没有可用的连线，已留空');
    } else if (blocks.has('关系图')) warnings.push('关系图为空，已留空');
    const relationsNote = sections ? '' : section('关系注记');
    const chatVoice = sections ? '' : section('网聊口吻');
    const personaCleaned = personaMode === 'cleaned' ? read('persona') : '';
    if ((!sections || sections.includes('persona')) && personaMode === 'cleaned' && !personaCleaned) warnings.push('没有提炼出人设');
    if ((!sections || sections.includes('world')) && !world) warnings.push('没有提炼出世界观');
    if ((!sections || sections.includes('history')) && !history) warnings.push('没有提炼出历史故事');
    if ((!sections || sections.includes('relations')) && !relBlock && !blocks.has('关系图')) warnings.push('没有提炼出人物关系图');
    const placeData = parseCleanPlaces(section('所在地'), section('剧情地点'));
    // 叙述者段只作分隔，绝不落盘。
    const relationNow = section('目前关系');
    const knowsUser = section('已知用户');
    return {
        placeData, people: parsePeople(section('主要人物')), ...(relationNow && { relationNow }), ...(knowsUser && { knowsUser }),
        world, history, relationsMermaid, relationsNote, chatVoice, personaCleaned, warnings,
        hasAny: !!(world || history || relationsMermaid || relationsNote || chatVoice || personaCleaned || relationNow || knowsUser),
    };
}

/**
 * 给 prompt-builder / schedule-plan 用：把联系人的设定整理成注入块。
 * 有卡组 → 按卡片顺序取 enabled 的内容；没有 → 回退旧的 personaCard（旧联系人零回归）。
 */
export function resolveContactProfile(contact) {
    const cards = contact?.profileDeck?.cards;
    if (!Array.isArray(cards) || !cards.length) {
        return { persona: String(contact?.personaCard ?? ''), world: '', history: '', relations: '', loreEntries: [], customCards: [], hasDeck: false };
    }
    const on = cards.filter(c => c && c.enabled !== false && String(c.content ?? '').trim());
    const joined = kind => on.filter(c => c.kind === kind).map(c => String(c.content).trim()).join('\n\n');
    const hasPersonaCard = cards.some(c => c?.kind === 'persona');
    const relations = on.filter(c => c.kind === 'relations').map(c => [String(c.content).trim(), String(c.note ?? '').trim() && `关系注记：${String(c.note).trim()}`].filter(Boolean).join('\n')).join('\n\n');
    const asEntry = c => ({ id: c.id, title: String(c.title ?? ''), content: String(c.content).trim() });
    return {
        persona: hasPersonaCard ? joined('persona') : String(contact?.personaCard ?? ''),
        world: joined('world'),
        history: joined('history'),
        relations,
        loreEntries: on.filter(c => c.kind === 'lore_entry').map(asEntry),
        customCards: on.filter(c => c.kind === 'custom').map(asEntry),
        hasDeck: true,
    };
}

/** 启用中的 persona 卡拼合正文（同步到 contact.personaCard）；卡组里没有人设卡时返回 null（不动旧人设）。 */
export function derivePersonaText(deck) {
    const cards = Array.isArray(deck?.cards) ? deck.cards : [];
    if (!cards.some(c => c.kind === 'persona')) return null;
    return cards.filter(c => c.kind === 'persona' && c.enabled !== false).map(c => c.content).join('\n\n');
}
