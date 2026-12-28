// api 子模块：角色卡设定卡组（profileDeck）。
// 设定卡组跟着联系人；清洗出来的资料按卡和开局存，首次超量只提示，用户确认后才清洗。
// 总开关关着：任何写操作与清洗一律拒绝，零请求零写盘。
import { LiveError } from './errors.js';
import { createDeckCards } from './profile-deck/deck-cards.js';
import { createDeckClean } from './profile-deck/deck-clean.js';
import { createDeckSources } from './profile-deck/deck-sources.js';

const OFF_MESSAGE = '蓝图 Live 已关闭';

export function createProfileDeckApi(ctx) {
    const { host, store, kernel, clock, bus, subApi, getSettings, getBaseState: getComposedState } = ctx;
    const requireOn = () => { if (!kernel.isEnabled()) throw new LiveError('rejected', OFF_MESSAGE); };
    const currentChatId = () => host.getChatId?.() ?? null;
    const api = {};
    const deck = { ctx, host, store, kernel, clock, bus, subApi, getSettings, getComposedState, requireOn, currentChatId, api };
    const sources = createDeckSources(deck);
    const cards = createDeckCards(deck, sources);
    const { getCardCleanProtection, prepareFirstCardMessage, shouldPromptCardClean, dismissCardCleanPrompt,
        runCardClean, completeCardClean, runFirstClean, runUpdateClean, estimateProfileDeckTokens, useRawCardPersona } = createDeckClean(deck, sources, cards);

    Object.assign(api, {
        getCardCleanProtection, prepareFirstCardMessage, shouldPromptCardClean, dismissCardCleanPrompt,
        ...sources.api, ...cards.api, runCardClean, completeCardClean, runFirstClean, runUpdateClean, estimateProfileDeckTokens, useRawCardPersona,
    });
    return api;
}
