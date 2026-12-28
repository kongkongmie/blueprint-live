// 这次清洗对着哪张卡、哪个开局：发请求前定下来，写入前再核对一遍，换了就作废。
import { cardMaterial } from '../../memory/card-import.js';
import { cardNameIsHolder, effectiveCardKind } from '../../memory/card-kind.js';
import { hashText } from '../../memory/context-reader.js';
import { readName } from '../../memory/lore-people.js';
import { LiveError, makeAbortReason, normalizeError } from '../errors.js';
import { netFor } from './clean-net.js';
import { sameStoryChat } from '../state-view.js';

/** 和 dossier/schema.js 的 cardKeyOf 同一套；酒馆群聊没有单独的卡，用读到的那张。 */
export const cardKey = raw => String(raw?.avatar || raw?.cardId || raw?.charName || '');

export function createCleanTarget({ ctx, host, store, getComposedState, requireOn, currentChatId }, { resolveTarget }) {
    /** 读到的原卡；没有卡是 null。 */
    function readRaw() {
        if (store.getLifeId() == null) return host.getCardRawSources?.() ?? null;
        const imported = getComposedState().appData?.cardImport, material = cardMaterial(imported);
        return material && { ...material, charName: imported.name };
    }
    function findContact(contactId, raw) {
        if (contactId || store.getLifeId() == null) return resolveTarget(contactId, raw);
        return Object.values(getComposedState().contacts).find(value => value.name === raw?.charName && value.cardAvatar === raw?.avatar) ?? null;
    }

    async function open({ contactId, expectedChatId, signal, netId } = {}) {
        requireOn();
        const chatId = currentChatId(), lifeId = store.getLifeId();
        const home = lifeId == null ? host.getHomeChatRef?.() ?? null : null;
        const check = () => {
            requireOn();
            if (signal?.aborted) throw normalizeError(signal.reason ?? makeAbortReason('AbortError', '已取消'), { signal });
            if (store.getLifeId() !== lifeId || (home && !sameStoryChat(home, host.getHomeChatRef?.())) || currentChatId() !== chatId
                || (expectedChatId != null && String(chatId ?? '') !== String(expectedChatId))) {
                throw new LiveError('rejected', '当前聊天已切换，请重新打开');
            }
        };
        check();
        if (contactId && (!getComposedState().contacts[contactId] || getComposedState().contacts[contactId].isBrain)) throw new LiveError('not_found', `没有这个联系人：${contactId}`);
        // 认卡和原料可能还没读进来
        if (ctx.lorePeople && (!getComposedState().appData?.cardImport || lifeId != null && !readRaw())) {
            await ctx.lorePeople.fill().catch(() => {});
            check();
        }
        const raw = readRaw();
        if (!raw || (chatId == null && lifeId == null)) throw new LiveError('rejected', '现在没有可整理的角色卡');
        const appData = getComposedState().appData ?? {}, contact = findContact(contactId, raw);
        const imported = appData.cardImport?.name === raw.charName ? appData.cardImport : null;
        const holder = !!imported && cardNameIsHolder(appData);
        const name = readName(raw.charName) ?? { name: raw.charName, aliases: [] };
        const key = cardKey(raw), live = () => store.getChatState(lifeId ?? chatId)?.appData;
        return {
            chatId, lifeId, home, raw, contact, check, key, netId: netFor({ lifeId, dossiers: live()?.dossiers, cardKey: key, netId, contact }), appData: live, kind: effectiveCardKind(appData), name: raw.charName,
            fingerprint: imported?.fingerprint ?? hashText(JSON.stringify(raw.fields ?? []), Infinity),
            main: holder ? null : { name: name.name, aliases: [...new Set([raw.charName, ...name.aliases])].filter(alias => alias !== name.name) },
            holders: holder ? [raw.charName] : [],
            userNames: [host.getUserName?.(), store.getPhoneState()?.user?.displayName].filter(Boolean),
        };
    }
    return { open, readRaw, findContact };
}
