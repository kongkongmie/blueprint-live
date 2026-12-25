// 正文手机消息「这个显示名是谁」。模型在正文里写一行读者看不见的名片：
//   <!--手机名片｜显示名｜本名｜大号或小号｜知道或不知道-->
// 预设的「清除多余内容」只在显示和发送时去掉注释，存档原文还在，这里直接读原文。
// 名单每次都从当前聊天现有的楼层重算，重抽、换候选、删楼后自然跟着变；用户亲手认的（by: 'user'）优先，不受影响。
import { hashText } from './context-reader.js';
import { stripIsolated } from './story-import.js';

const CARD = /<!--\s*手机名片\s*[｜|]([^\n]*?)-->/g;
const NOBODY = /^(?:|无|不明|未知|不详|没有|陌生人|路人|[?？]+)$/;
const USER = new Set(['我', 'user', '<user>', '{{user}}', '＜user＞', '用户']);
const cleanName = text => String(text ?? '').split(/[（(]/)[0].trim().slice(0, 40);

/** 一层楼里的名片。写得不全也认：缺「大小号」按大号，缺「知道」按知道。 */
export function parseNameCards(mes) {
    if (!String(mes ?? '').includes('手机名片')) return [];
    return [...stripIsolated(mes).matchAll(CARD)].flatMap(([, body]) => {
        const [name, real, kind = '', known = ''] = body.split(/[｜|]/).map(s => s.trim());
        const handle = cleanName(name);
        if (!handle || real === undefined) return [];
        return [{ name: handle, real: NOBODY.test(real) ? '' : cleanName(real), alt: /小号/.test(kind), known: !/不|没|未/.test(known) }];
    });
}

/** 正文里自动收进手机的人，编号由聊天和显示名决定：重扫、换回旧候选都是同一个人。 */
export const storyPersonId = (chatId, name) => `story-auto:${hashText(`${chatId}|${name}`, 120)}`;

/** 当前聊天里每个显示名最后一张名片。 */
export function readNameCards(chat) {
    const cards = new Map();
    for (const row of chat ?? []) {
        if (!row || row.is_user || row.extra?.blueprintLive) continue;
        for (const card of parseNameCards(row.mes)) cards.set(card.name, card);
    }
    return cards;
}

/** 名片写明是用户本人的显示名：这些行算「我」发的。 */
export const ownHandles = (cards, userNames = []) => [...cards.values()].filter(c => USER.has(c.real) || userNames.includes(c.real)).map(c => c.name);

/**
 * 名片 + 用户亲手认的 → { [显示名]: { as: 'nick', of } | { as: 'alt', of, real, known } | { as: 'self' } }。
 * nick = 就是某人，并进 TA 的会话；alt = 另开一个会话，of 可能为空（正主不在通讯录）。
 * self = 用户说过「TA 就是 TA 自己」，名片不再作数。
 * 用户还不知道是谁的，不论大小号都先当 alt，知道了再归位。同名多人分不清时不下结论。
 */
export function resolveStoryNames({ cards, previous = {}, contacts, isVisible, exists = id => !!contacts[id], chatId, userNames = [] }) {
    const out = {};
    const own = new Set(ownHandles(cards, userNames));
    for (const card of cards.values()) {
        if (!card.real || own.has(card.name)) continue;
        const people = Object.values(contacts).filter(c => c.kind !== 'group' && isVisible(c) && c.id !== storyPersonId(chatId, card.name)
            && [c.name, c.remark, ...(c.aliases ?? [])].includes(card.real));
        if (people.length > 1) continue;
        const of = people[0]?.id ?? '';
        if (card.alt || !card.known) out[card.name] = { as: 'alt', of, real: card.real, known: card.known, by: 'card' };
        else if (card.real !== card.name) out[card.name] = { as: 'nick', of: of || storyPersonId(chatId, card.real), real: card.real, by: 'card' };
    }
    for (const [name, item] of Object.entries(previous)) if (item?.by === 'user' && (item.as === 'self' || exists(item.of))) out[name] = item;
    return out;
}

/** 已并进别人会话的自动联系人：{ [自动编号]: 正主编号 }。甲是乙、乙又是丙时，甲直接指到丙。 */
export function mergedPeople(names, chatId) {
    const out = {};
    for (const [name, item] of Object.entries(names ?? {})) {
        const id = storyPersonId(chatId, name);
        if (item.as === 'nick' && item.of && item.of !== id) out[id] = item.of;
    }
    return Object.fromEntries(Object.keys(out).flatMap(id => {
        const seen = new Set([id]);
        let to = out[id];
        while (out[to] && !seen.has(to)) { seen.add(to); to = out[to]; }
        return seen.has(to) ? [] : [[id, to]]; // 互相指认，谁也不并谁
    }));
}

/** 给正文模型看的已知名单，一人一行。 */
export function describeStoryNames({ cards, names, contacts, userName }) {
    const own = new Set(ownHandles(cards, [userName]));
    return [...new Set([...cards.keys(), ...Object.keys(names)])].map(name => {
        if (own.has(name)) return `${name}＝${userName}本人`;
        const item = names[name] ?? {};
        const real = item.as === 'self' ? '' : contacts[item.of]?.name || item.real || cards.get(name)?.real;
        if (!real) return `${name}＝无`;
        const alt = item.as ? item.as === 'alt' : cards.get(name)?.alt;
        const known = item.as === 'alt' ? item.known : true;
        return `${name}＝${real}｜${(item.by === 'card' ? cards.get(name)?.alt : alt) ? '小号' : '大号'}｜${known ? '知道' : '不知道'}`;
    });
}
