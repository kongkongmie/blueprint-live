// 设定卡组视图。估算值只供展示，不写回原卡。
export const DECK_SOFT_TOKENS = 3000;
export const CARD_KIND_META = Object.freeze({
    persona: '人设·原味照搬', world: '轻量世界观', history: '历史故事', relations: '人物关系图',
    lore_entry: '世界书条目', custom: '自定义卡片',
});

export function estimateTextTokens(text) {
    let tenths = 0;
    for (const ch of String(text ?? '')) tenths += ch.charCodeAt(0) < 128 ? 3 : 10;
    return Math.ceil(tenths / 10);
}

export function buildProfileDeckView(data, contactId) {
    const contact = data.getContact?.(contactId);
    const saved = data.getProfileDeck?.(contactId) ?? contact?.profileDeck;
    const deck = saved ?? {
        version: 1, cleanedAt: 0, cleanedSource: null,
        cards: contact?.personaCard ? [{
            id: 'card-persona', kind: 'persona', title: '手机人设', content: contact.personaCard,
            format: 'text', note: '', copyMode: 'verbatim', enabled: true,
            sources: [{ type: 'contact', title: '联系人档案' }], loreRef: null, updatedAt: 0,
        }] : [],
    };
    const cards = deck.cards.map(card => ({ ...card, tokens: estimateTextTokens(card.content + (card.note || '')) }));
    const active = cards.filter(c => c.enabled !== false);
    const estimate = data.estimateProfileDeckTokens?.(deck);
    const totalTokens = estimate?.totalTokens ?? active.reduce((sum, c) => sum + c.tokens, 0);
    const totalChars = estimate?.totalChars ?? active.reduce((sum, c) => sum + c.content.length + (c.note?.length || 0), 0);
    const rawChars = deck.cleanedSource?.rawChars ?? estimate?.rawChars ?? 0;
    const delta = rawChars - totalChars;
    const savedPercent = rawChars ? Math.floor(delta * 1000 / rawChars) / 10 : 0;
    const comparison = rawChars ? `原始素材 ${rawChars.toLocaleString('zh-CN')} 字 · 现启用 ${totalChars.toLocaleString('zh-CN')} 字${savedPercent > 0 ? `，省约 ${savedPercent}%` : ''}` : '';
    let heaviest = null;
    for (const c of active) {
        if (!heaviest || c.tokens > heaviest.tokens) heaviest = c;
    }
    const tokenGuide = {
        heavy: totalTokens > DECK_SOFT_TOKENS,
        softTokens: DECK_SOFT_TOKENS,
        heaviestTitle: heaviest?.title ?? '',
        heaviestTokens: heaviest?.tokens ?? 0,
    };
    return { deck, cards, totalTokens, totalChars, rawChars, enabledCount: active.length, cardCount: cards.length,
        fallback: !saved && !!cards.length, comparison, tokenGuide };
}

export function filterWorldBookEntries(entries, query) {
    const q = String(query ?? '').trim().toLowerCase();
    return (entries ?? []).filter(e => !q || [e.title, ...(e.keys ?? []), e.content].some(t => String(t ?? '').toLowerCase().includes(q)));
}

export { buildCleanPlanFromSelection, fieldRole, loreKey } from '../memory/clean-selection.js';
