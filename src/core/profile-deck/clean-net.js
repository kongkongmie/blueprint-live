// 这次清洗写进哪张关系网。同层只有 main；人生里一张卡一张网，并过网的跟着那张走。纯函数。
import { hashText } from '../../memory/context-reader.js';

export const MAIN_NET = 'main';

/** netId：指定要更新哪一张；没指定就按卡找，没有就起一个新的。 */
export function netFor({ lifeId, dossiers = {}, cardKey, netId, contact }) {
    if (lifeId == null) return MAIN_NET;
    if (netId && Object.hasOwn(dossiers, netId)) return netId;
    const has = id => dossiers[id]?.cardKeys?.includes(cardKey);
    if (contact?.netId && has(contact.netId)) return contact.netId;
    const own = Object.keys(dossiers).find(has);
    if (own) return own;
    const fresh = 'net-' + hashText(cardKey, cardKey.length);
    let id = fresh;
    for (let n = 2; Object.hasOwn(dossiers, id); n++) id = `${fresh}-${n}`; // 拆过网，编号还被占着
    return id;
}

/** 不在这张网里的联系人，拿去核对是不是互相认识。 */
export const otherNetContacts = (contacts, netId) => Object.values(contacts)
    .filter(contact => contact.netId !== netId && !contact.isBrain && contact.kind !== 'group');
