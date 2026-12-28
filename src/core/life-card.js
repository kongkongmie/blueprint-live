// 见面前给没有角色卡的联系人建一张酒馆角色卡：照手机里的设定填，标明是「Live 角色」，不请求模型。
import { brainFeaturePersona } from './brain-feature.js';
import { meetAvatar, meetLife } from '../storage/life-chats.js';
import { resolveContactProfile } from '../memory/card-cleaner.js';
import { EMPTY_DOSSIER, dossierFor } from '../memory/dossier-source.js';
import { labeled } from '../memory/prompts.js';

/** 总览、经历、前情和 IF 设定每次见面都会现带，不写进卡里。 */
export function liveCard(settings, contact, featurePersona = '', dossier = EMPTY_DOSSIER) {
    const deck = resolveContactProfile(contact);
    const part = (label, text) => text.trim() && labeled(settings, label, text.trim(), '\n');
    return {
        name: contact.name,
        description: [featurePersona || deck.persona.trim(), part('world', dossier.world), part('relations', dossier.relations),
            part('extraCards', [...deck.loreEntries, ...deck.customCards].map(card => card.content).join('\n\n'))].filter(Boolean).join('\n\n'),
    };
}

export function createLifeCard(ctx) {
    const { host, store, bus } = ctx;
    /** 返回能用的角色卡文件名。Live 自己建的卡，手机里改过设定就跟着更新；在酒馆里手改过的不动。 */
    return async function ensureCard({ lifeId, contactId, cardChoice }) {
        const st = host.lifeMeet, life = meetLife(store.getSettings(), lifeId);
        const contact = life.phone.contacts[contactId];
        const fromTavern = contact.cardOriginName && contact.cardAvatar;
        const usePhone = fromTavern && cardChoice === 'phone';
        if (fromTavern && !usePhone && st.hasCard(contact.cardAvatar)) return contact.cardAvatar;
        const avatar = fromTavern ? contact.meetPhoneAvatar : meetAvatar(life, contactId);
        const wanted = { marker: JSON.stringify([lifeId, contactId]), card: liveCard(store.getSettings(), contact, brainFeaturePersona(ctx, contact, lifeId, { card: true }),
            dossierFor({ cardFiles: life.phone.cardFiles, appData: life.chat?.appData }, contact)) };
        if (avatar && st.hasCard(avatar)) {
            await st.syncCard?.({ avatar, ...wanted }).catch(() => {}); // 没更新成就先用旧的
            return avatar;
        }
        const made = await st.saveCard(wanted);
        await store.scoped(lifeId).mutatePhone(phone => {
            const current = phone.contacts[contactId];
            if (current) current[fromTavern ? 'meetPhoneAvatar' : 'cardAvatar'] = made;
        });
        bus.emit('lives:changed', { lifeId });
        return made;
    };
}
