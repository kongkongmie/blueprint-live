// 见面前给没有角色卡的联系人建一张酒馆角色卡：照手机里的设定填，标明是「Live 角色」，不请求模型。
import { meetAvatar } from '../storage/life-chats.js';
import { resolveContactProfile } from '../memory/card-cleaner.js';
import { labeled } from '../memory/prompts.js';

/** 之前发生的事每次见面都会现带，不写进卡里。 */
export function liveCard(settings, contact) {
    const deck = resolveContactProfile(contact);
    const part = (label, text) => text.trim() && labeled(settings, label, text.trim(), '\n');
    return {
        name: contact.name,
        description: [deck.persona.trim(), part('world', deck.world), part('relations', deck.relations),
            part('extraCards', [...deck.loreEntries, ...deck.customCards].map(card => card.content).join('\n\n'))].filter(Boolean).join('\n\n'),
    };
}

export function createLifeCard({ host, store, bus }) {
    /** 返回能用的角色卡文件名。Live 自己建的卡，手机里改过设定就跟着更新；在酒馆里手改过的不动。 */
    return async function ensureCard({ lifeId, contactId }) {
        const st = host.lifeMeet, life = store.getSettings().lives[lifeId];
        const avatar = meetAvatar(life, contactId);
        const wanted = { marker: JSON.stringify([lifeId, contactId]), card: liveCard(store.getSettings(), life.phone.contacts[contactId]) };
        if (avatar && st.hasCard(avatar)) {
            await st.syncCard?.({ avatar, ...wanted }).catch(() => {}); // 没更新成就先用旧的
            return avatar;
        }
        const made = await st.saveCard(wanted);
        await store.scoped(lifeId).mutatePhone(phone => { if (phone.contacts[contactId]) phone.contacts[contactId].cardAvatar = made; });
        bus.emit('lives:changed', { lifeId });
        return made;
    };
}
