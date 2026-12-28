// 清洗的入口：要不要先整理、并发时共用一次请求、没洗成时照旧能聊。请求与写入在 first-clean.js、update-clean.js。
import { cardMaterial } from '../../memory/card-import.js';
import { CARD_TOKEN_LIMIT } from '../../memory/card-kind.js';
import { estimateDeckStats, normalizeProfileDeck } from '../../memory/card-cleaner.js';
import { buildPromptPreview } from '../../apps/prompt-preview.js';
import { LiveError } from '../errors.js';
import { isContactHomeChat } from '../state-view.js';
import { createCleanRequest } from './clean-request.js';
import { MAIN_NET, netFor } from './clean-net.js';
import { cardKey, createCleanTarget } from './clean-target.js';
import { createFirstClean } from './first-clean.js';
import { createUpdateClean } from './update-clean.js';

export function createDeckClean(deck, sources, { saveRawPersona }) {
    const { ctx, host, store, kernel, bus, getComposedState, requireOn, currentChatId, api } = deck;
    const target = createCleanTarget(deck, sources), callModel = createCleanRequest(deck);
    const firstClean = createFirstClean(deck, sources, target, callModel), updateClean = createUpdateClean(deck, target, callModel);
    const inFlight = new Map(); // 一张卡一次请求：同一个开局里谁点都共用
    const placeKey = () => JSON.stringify([store.getLifeId(), currentChatId()]);
    const chatState = chatId => { try { return chatId == null ? null : store.getChatState(chatId); } catch { return null; } };

    function rawCharsOf(raw) {
        const fieldChars = (raw?.fields ?? []).reduce((n, f) => n + (f.chars ?? 0), 0);
        const loreChars = (raw?.embeddedBook?.entries ?? []).filter(e => !e.disabled).reduce((n, e) => n + (e.chars ?? 0), 0);
        return fieldChars + loreChars;
    }

    return {
        getCardCleanProtection: () => host.getToolInputState?.() ?? null,
        // 只读预检，先于草稿消费和消息落库。清洗中并发发送沿用同一请求。
        prepareFirstCardMessage(contactId, pending, loaded = false) {
            const running = inFlight.get(placeKey());
            // 正在整理就等它；没整理成也照原卡聊，只有太长的还拦着
            if (running) return running.then(() => {}, () => api.prepareFirstCardMessage(contactId, pending, true));
            const material = getComposedState().appData?.cardImport;
            const target = getComposedState().contacts[contactId];
            const lifeId = store.getLifeId(), chatId = currentChatId();
            const mightUseCard = material && (!target || target.name === material.name)
                || lifeId == null && (host.getCardRawSources?.()?.boundBooks?.length || host.getCardRawSources?.()?.embeddedBook);
            if (!loaded && mightUseCard && !cardMaterial(material) && ctx.lorePeople) {
                return ctx.lorePeople.fill().catch(() => {}).then(() => {
                    if (store.getLifeId() !== lifeId || currentChatId() !== chatId) throw new LiveError('rejected', '聊天已切换，写好的话会保留');
                    return api.prepareFirstCardMessage(contactId, pending, true);
                });
            }
            if (material && !cardMaterial(material) && target?.name === material.name && !target.profileDeck?.cleanedAt) {
                if (!target.personaCard?.trim()) throw new LiveError('rejected', '读不到原角色卡，请重新导入设定');
                return;
            }
            if (pending?.waitOnly) return;
            const hint = api.shouldPromptCardClean(contactId);
            if (!hint.requiresClean) return;
            const preview = buildPromptPreview(ctx.api, contactId, undefined, pending);
            if (hint.kind === 'world' || Math.max(hint.estRawTokens, preview?.tokens ?? 0) > CARD_TOKEN_LIMIT) {
                throw new LiveError('budget', '请先整理设定，写好的话会保留。', {
                    detail: { type: 'card-clean', chatId: hint.chatId, tokens: Math.max(hint.estRawTokens, preview?.tokens ?? 0), kind: hint.kind },
                });
            }
        },
        shouldPromptCardClean(contactId) {
            const none = { shouldPrompt: false, canClean: false, contactId: null, charName: '', rawChars: 0, estRawTokens: 0 };
            if (!kernel.isEnabled() || store.getLifeId() === 'brain') return none;
            const chatId = currentChatId();
            if (chatId == null && store.getLifeId() == null) return none;
            const material = getComposedState().appData;
            const imported = material?.cardImport;
            const inLife = store.getLifeId() != null;
            const raw = inLife ? imported && { ...imported, charName: imported.name } : host.getCardRawSources?.();
            if (!raw) return none;
            const contact = inLife && !contactId
                ? Object.values(getComposedState().contacts).find(value => value.name === raw.charName && value.cardAvatar === raw.avatar)
                : sources.resolveTarget(contactId, raw);
            if (inLife && !contact) return none;
            const candidate = !contactId && !contact
                ? ctx.api?.getPendingFriends?.().find(friend => friend.name === raw.charName)
                : null;
            if ((contactId && !contact) || (contact && ((inLife ? contact.cardAvatar !== raw.avatar : !isContactHomeChat(contact, host.getHomeChatRef?.())) || contact.name !== raw.charName))) return none;
            const appData = chatState(store.getLifeId() ?? chatId)?.appData, dossiers = appData?.dossiers;
            const netId = netFor({ lifeId: store.getLifeId(), dossiers, cardKey: cardKey(raw), contact }), own = dossiers?.[netId];
            const cleaned = !!(own?.cleanedAt || contact?.profileDeck?.cleanedAt);
            // 这张卡在别的开局洗过：直接用卡层起步，不用再请求
            const cardReady = !!store.getPhoneState()?.cardFiles?.[cardKey(raw)]?.cleanedAt;
            const cleanFailed = contact?.profileDeck?.cleanFailed === true;
            const missing = (appData?.cleanRetry?.[netId] ?? contact?.profileDeck?.cleanRetry)?.missing ?? [];
            if (!cleanFailed && !missing.length && own?.cleanedAt) return none;
            const rawChars = rawCharsOf(raw);
            const estRawTokens = (raw.fields ?? []).reduce((n, f) => n + (f.estTokens ?? 0), 0)
                + (raw.embeddedBook?.entries ?? []).filter(e => !e.disabled).reduce((n, e) => n + (e.estTokens ?? 0), 0);
            return {
                shouldPrompt: !cleanFailed && !cleaned && !cardReady && chatState(chatId)?.cardCleanDismissed !== true,
                requiresClean: !contact?.profileDeck?.rawPersonaOnly && !cleaned && !cardReady, cardReady,
                canClean: true, chatId, contactId: contact?.id ?? candidate?.id ?? null, needsContact: !contact, cleanFailed, missing,
                charName: raw.charName, rawChars, estRawTokens: imported?.tokens ?? estRawTokens, kind: material?.cardKind ?? imported?.kind,
            };
        },

        async dismissCardCleanPrompt(expectedChatId) {
            requireOn();
            const chatId = currentChatId();
            if (chatId == null) return;
            if (expectedChatId != null && expectedChatId !== chatId) throw new LiveError('rejected', '当前正文已切换');
            await store.mutateChat(s => { s.cardCleanDismissed = true; }, chatId);
            bus.emit('profile-deck:changed', { contactId: null, dismissed: true });
        },

        async useRawCardPersona(contactId, expectedChatId) {
            requireOn();
            const hint = api.shouldPromptCardClean(contactId);
            if (!hint.cleanFailed || String(hint.chatId ?? '') !== expectedChatId) throw new LiveError('rejected', '请回到原聊天重新打开');
            const imported = cardMaterial(getComposedState().appData?.cardImport);
            const source = imported ?? host.getCardRawSources?.();
            const fields = hint.kind === 'world' ? [] : (source?.fields ?? []).filter(field => /^(?:char_desc|char_personality|description|personality)$/.test(field.id));
            await saveRawPersona(contactId, { fields });
            if (hint.kind === 'world') await store.mutateChat(chat => { chat.appData.worldPersonaOnly = true; }, hint.chatId);
        },
        /** 首次清洗。素材、线路、取消见 first-clean.js；estimateOnly 只估 token。 */
        async runFirstClean(options = {}) {
            if (options.estimateOnly) return firstClean(options);
            const key = placeKey();
            if (inFlight.has(key)) return inFlight.get(key);
            const lifeId = store.getLifeId(), chatId = currentChatId();
            const hint = kernel.isEnabled() ? api.shouldPromptCardClean(options.contactId) : {};
            const pending = firstClean(options).catch(async error => {
                const here = kernel.isEnabled() && store.getLifeId() === lifeId && currentChatId() === chatId;
                if (hint.requiresClean && hint.contactId && here && !options.signal?.aborted
                    && (options.expectedChatId == null || String(chatId ?? '') === String(options.expectedChatId))) {
                    await saveRawPersona(hint.contactId, {}, { failedOnly: true });
                }
                throw error;
            }).finally(() => inFlight.delete(key));
            inFlight.set(key, pending);
            return pending;
        },
        /** 更新清洗：只返回前后对比，写入走 applyUpdateClean。 */
        async runUpdateClean(options = {}) {
            if (options.estimateOnly) return updateClean(options);
            const key = 'update' + placeKey();
            if (!inFlight.has(key)) inFlight.set(key, updateClean(options).finally(() => inFlight.delete(key)));
            return inFlight.get(key);
        },

        // 旧界面的两个入口，等资料页换上新的就可以去掉。
        async runCardClean(contactId, options = {}) {
            const out = await api.runFirstClean({ ...options, contactId });
            return { ...out, deck: api.getProfileDeck(out.contactId ?? contactId) ?? normalizeProfileDeck(null), people: out.people.length };
        },
        async completeCardClean(contactId, options = {}) {
            const lifeId = store.getLifeId(), chat = chatState(lifeId ?? currentChatId())?.appData;
            const netId = options.netId ?? (lifeId == null ? MAIN_NET : getComposedState().contacts[contactId]?.netId || Object.keys(chat?.cleanRetry ?? {})[0]);
            const retry = chat?.cleanRetry?.[netId] ?? api.getProfileDeck(contactId)?.cleanRetry;
            if (!retry) throw new LiveError('rejected', '没有待补全的资料');
            return api.runCardClean(contactId, { ...options, retry });
        },

        estimateProfileDeckTokens(deck) {
            const d = normalizeProfileDeck(deck);
            return estimateDeckStats(d, d.cleanedSource?.rawChars ?? 0);
        },
    };
}
