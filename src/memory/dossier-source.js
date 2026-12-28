// 手机资料（世界观、关系图、总览、对用户、经历、IF 设定、前情）的唯一引用处：所有请求都从这里拿。
// 规格 方案/手机资料.md。src/core/dossier/resolve.js 合入后，把下面的 resolver 换成它的 resolveDossier 就通了。
import { sameStoryChat, storyChatKey } from '../core/story-chat-key.js';
import { messageLine, recentPhoneMessages } from './message-format.js';
import { labeled, promptLabel, renderTemplate, resolvePrompt } from './prompts.js';

const SHARED = ['world', 'relations', 'cast', 'ifSetting', 'prior']; // 同一张关系网里人人一样
const OWN = ['toUser', 'past'];
import { resolveDossier } from '../core/dossier/resolve.js';
let resolver = resolveDossier;
export const connectDossier = fn => { resolver = fn; };

const pack = raw => {
    const out = Object.fromEntries([...SHARED, ...OWN].map(key => [key, String(raw?.[key] ?? '').trim()]));
    return { ...out, ready: Object.values(out).some(Boolean) };
};
export const EMPTY_DOSSIER = Object.freeze(pack(null));

/** 这位联系人属不属于眼前这个正文。人生里没有正文，都算。 */
function belongs(contact, home) {
    if (!home) return true;
    return contact.personaSource === 'phone' ? (contact.storyChats ?? []).includes(storyChatKey(home)) : sameStoryChat(contact.homeChat, home);
}

/**
 * state：组合视图，或 { cardFiles, appData, storyHome }。没清洗过全是空串，ready 为 false。
 * 别的正文里的人只拿卡层的世界观，这个聊天的关系和经历不给。here：调用方已确认 TA 就在这个正文里。
 */
export function dossierFor(state, contact, { here = false } = {}) {
    if (!contact || contact.isBrain) return EMPTY_DOSSIER;
    const appData = here || belongs(contact, state?.storyHome) ? state?.appData ?? {} : {};
    return pack(resolver({ phone: { cardFiles: state?.cardFiles ?? {}, contacts: state?.contacts ?? {} }, appData, contact }));
}

/** TA 在哪张关系网。同层固定一张；人生里没归网的是空串。 */
const netOf = (state, contact) => contact.netId || (state?.storyHome ? 'main' : '');
function byNet(state, members) {
    const nets = new Map();
    for (const member of members) {
        const id = netOf(state, member.contact);
        if (!nets.has(id)) nets.set(id, []);
        nets.get(id).push(member);
    }
    return nets;
}
const namesOf = members => members.map(m => m.name ?? m.contact.name).join('、');

/** 群聊的公共资料：同一张网只留一遍；来自不同网的各带一份，写明是哪几位这边的。members：[{ contact, dossier, name? }]。 */
export function groupDossier(state, members, settings) {
    const nets = [...byNet(state, members).values()];
    const side = (list, key) => {
        const text = [...new Set(list.map(m => m.dossier[key]).filter(Boolean))].join('\n\n');
        return text && nets.length > 1 ? [promptLabel(settings, 'netSide', { names: namesOf(list) }), text].filter(Boolean).join('\n') : text;
    };
    return pack(Object.fromEntries(SHARED.map(key => [key, nets.map(list => side(list, key)).filter(Boolean).join('\n\n')])));
}

/** 刷动态：旁白替所有人写，每张网各给一份，写清谁和谁认识。都没清洗过就什么都不加。 */
export function feedNets(state, settings) {
    const members = Object.values(state.contacts ?? {}).filter(c => c.kind !== 'group' && !c.isBrain && !state.hiddenCardIds?.has(c.id) && belongs(c, state.storyHome))
        .map(contact => ({ contact, dossier: dossierFor(state, contact) }));
    if (!members.some(m => m.dossier.ready)) return '';
    return [...byNet(state, members)].map(([id, list]) => {
        const net = groupDossier(state, list, settings);
        return [promptLabel(settings, id ? 'feedNet' : 'feedAlone', { names: namesOf(list) }), net.world && labeled(settings, 'world', net.world),
            labeled(settings, 'relations', net.relations, '\n'), net.cast && renderTemplate(resolvePrompt('cast', settings).text, { content: net.cast }), labeled(settings, 'history', net.prior),
            net.ifSetting && renderTemplate(resolvePrompt('if_setting', settings).text, { content: net.ifSetting })].filter(Boolean).join('\n');
    }).join('\n\n');
}

const QUIET_LINES = 6;
/** TA 在的、没有用户的群，给查手机当底稿：已经建了的带最近几句，资料里提到、还没建的只有名字和成员。 */
export function quietGroups(state, contact) {
    if (contact.isBrain) return [];
    const { contacts = {}, threads = {} } = state ?? {}, noted = notedGroups(state, contact);
    const built = Object.values(contacts).filter(g => g.kind === 'group' && g.withUser === false && g.participantIds?.includes(contact.id));
    const names = g => [g.name, ...(g.formerNames ?? [])];
    return [
        ...built.map(g => [
            headOf(g.name, g.participantIds.map(id => contacts[id]?.name).filter(Boolean), g.reason || noted.find(n => names(g).includes(n.name))?.reason),
            ...recentPhoneMessages(threads[g.id], QUIET_LINES).filter(m => !['sep', 'system_note'].includes(m.kind)).map(m => messageLine(m, m.speaker || contacts[m.from]?.name || '群成员', '用户')),
        ].join('\n')),
        ...noted.filter(n => !built.some(g => names(g).includes(n.name))).map(n => headOf(n.name, n.members, n.reason)),
    ];
}
const headOf = (name, members, reason) => [name, members.join('、'), reason].filter(Boolean).join('｜');
function notedGroups(state, contact) {
    if (!belongs(contact, state?.storyHome)) return [];
    const mine = [contact.name, ...(contact.aliases ?? [])];
    return (state?.appData?.dossiers?.[netOf(state, contact)]?.groups ?? [])
        .filter(g => g?.withUser === false && g.state !== 'dismissed' && g.members?.some(name => mine.includes(name)));
}

/** 和用户的关系、经历，合成一段。 */
export const ownStory = dossier => [dossier.toUser, dossier.past].filter(Boolean).join('\n');
