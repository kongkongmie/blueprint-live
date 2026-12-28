// 聊天时读资料的唯一入口：按这个人所在的关系网，把卡层和网里的内容叠好，给出能直接进提示词的字符串，没有就是空串。
import { cardKeyOf, MAIN_NET, nameKey, normalizeCardFile, normalizeDossier } from './schema.js';
import { nameFinder } from './people-names.js';
import { relationGraph } from './relation-graph.js';
import { mergeWorld } from './world-text.js';

export const relationLine = ({ a, b, label, dashed }) => `${a} ${dashed ? '⇢' : '→'} ${b}${label ? `：${label}` : ''}`;
export const castLine = ({ name, text }) => `${name}：${text}`;

/** 这张网用了哪几张卡：清洗时记下的最准，还没洗过就看认卡结果和联系人自己。 */
export function netCards({ phone, appData, contact, dossier }) {
    const files = phone?.cardFiles ?? {};
    const guess = cardKeyOf(contact?.homeChat) || contact?.cardAvatar || (contact?.netId ? '' : appData?.cardImport?.avatar);
    return (dossier.cardKeys.length ? dossier.cardKeys : [guess]).filter(key => key && Object.hasOwn(files, key)).map(key => normalizeCardFile(files[key]));
}

export function resolveDossier({ phone, appData, contact } = {}) {
    const nets = appData?.dossiers ?? {}, netId = contact?.netId || MAIN_NET;
    const own = normalizeDossier(Object.hasOwn(nets, netId) ? nets[netId] : null);
    const cards = netCards({ phone, appData, contact, dossier: own });
    const find = nameFinder(...cards.map(card => card.people), Object.keys(own.people).map(name => ({ name })), contact?.name ? [contact] : []);
    const mine = contact?.name && Object.entries(own.people).find(([name]) =>
        [contact.name, ...(contact.aliases ?? [])].some(alias => nameKey(alias) === nameKey(name) || find(alias) === name))?.[1];
    return {
        world: mergeWorld(cards, own.worldExtra),
        relations: relationGraph(own.relations),
        cast: own.cast.map(castLine).join('\n'),
        ifSetting: own.ifSetting, prior: own.prior,
        toUser: mine?.toUser ?? '', past: mine?.past ?? '',
    };
}
