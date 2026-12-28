// 一轮请求太长时给的减负引导：只说明，不裁剪。
export const RECOMMENDED_BODY_TOKENS = 4000;

/** 根据最终装配分项生成纯说明性、非阻断的减 token 引导。 */
export function buildTokenAdvice({
    bodyTokens, headTailTokens = 0, softLimit = RECOMMENDED_BODY_TOKENS,
    hasDeck = false, isPhoneOnly = false, breakdown = {}
}) {
    const level = bodyTokens > softLimit * 2 ? 'very_heavy' : (bodyTokens > softLimit ? 'heavy' : 'light');
    const summary = level === 'light'
        ? ''
        : level === 'very_heavy'
            ? `提示词约 ${bodyTokens} tokens，明显超过建议值 ${softLimit}。仍会完整发送，建议先精简。`
            : `提示词约 ${bodyTokens} tokens（建议值 ${softLimit}），不会自动裁剪。想回复更快可以精简。`;

    const suggestions = [];
    if (level !== 'light') {
        const persona = breakdown.persona ?? 0;
        const extras = breakdown.extras ?? 0;
        const extrasCount = breakdown.extrasCount ?? 0;
        const worldRel = (breakdown.world ?? 0) + (breakdown.relations ?? 0);
        const history = breakdown.history ?? 0;

        if (!hasDeck && !isPhoneOnly && persona >= 1200) {
            suggestions.push({
                id: 'uncleaned_card',
                action: 'clean',
                tokens: persona,
                text: '还没整理过设定。让模型整理成卡组后，回信会更快；人设可以照搬原文',
            });
        }
        if (extras >= 600 && extrasCount > 0) {
            suggestions.push({
                id: 'many_extras',
                action: 'deck',
                tokens: extras,
                text: `已启用 ${extrasCount} 张世界书 / 补充卡（约 ${extras} token），可在设定卡组临时关掉当下用不到的条目`,
            });
        }
        if (persona >= 2200) {
            suggestions.push({
                id: 'heavy_persona',
                action: 'deck',
                tokens: persona,
                text: `人设约 ${persona} token，若觉得回信偏慢，可在设定卡组精简或改用「仅去杂讯 / AI 精简」重洗`,
            });
        }
        if (worldRel >= 1000) {
            suggestions.push({
                id: 'heavy_world_rel',
                action: 'deck',
                tokens: worldRel,
                text: `世界观、人物关系与总览合计约 ${worldRel} token，可在资料里适当精简`,
            });
        }
        if (history >= 1400) {
            suggestions.push({
                id: 'long_history',
                action: 'summary',
                tokens: history,
                text: `近期对话较长（约 ${history} token），整理小结后会变短`,
            });
        }
        suggestions.sort((a, b) => (b.tokens - a.tokens) || (a.action === 'clean' ? -1 : b.action === 'clean' ? 1 : 0));
        if (suggestions.length > 3) suggestions.length = 3;
        if (!suggestions.length) {
            suggestions.push({
                id: 'general_deck',
                action: 'deck',
                tokens: bodyTokens,
                text: '可在设定卡组里关闭暂时用不到的卡片，回信更快也更省',
            });
        }
    }

    return {
        level,
        softLimit,
        bodyTokens,
        headTailTokens,
        totalTokens: bodyTokens + headTailTokens,
        breakdown: { ...breakdown, headTail: headTailTokens },
        summary,
        suggestions,
    };
}
