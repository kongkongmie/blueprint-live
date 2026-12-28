// data 上的关系网接口。同层固定一张，只能看；人生里能并、能拆、能把人挪到另一张。并不并永远由用户说了算。
import { LiveError } from '../errors.js';
import { makeId } from '../../storage/schema.js';
import { chooseNetConflicts, joinNets, listNets, matchNets, moveContact } from './nets.js';
import { normalizeDossier, normalizeNetDenied } from './schema.js';

const own = (object, key) => key && Object.hasOwn(object ?? {}, key) ? object[key] : undefined;

export function createNetsApi({ store, bus, clock, getComposedState }, { place, appData, commit }, { cardsOf, changed }) {
    const inLife = at => { if (at.lifeId == null) throw new LiveError('rejected', '剧情手机里只有一张关系网'); };
    const missing = () => new LiveError('not_found', '没有这张关系网');

    return {
        listNets: () => listNets({ contacts: getComposedState().contacts, dossiers: appData().dossiers }, { story: store.getLifeId() == null }),
        /** 乙网并进甲网，两边的人都归甲网。返回两边写得不一样的地方，用户挑好后用 updateDossier 换。 */
        previewJoinNets(netId, otherId) {
            inLife(place());
            const first = own(appData().dossiers, netId), second = own(appData().dossiers, otherId);
            if (!first || !second || netId === otherId) throw missing();
            return joinNets(first, second, store.getPhoneState().cardFiles).conflicts;
        },
        async joinNets(netId, otherId, choices = {}) {
            const at = place();
            inLife(at);
            if (!netId || netId === otherId) throw missing();
            const conflicts = await commit(at, { chat(data, phone, chat) {
                const first = own(data.dossiers, netId), second = own(data.dossiers, otherId);
                if (!first || !second) throw missing();
                const joined = joinNets(first, second, phone.cardFiles);
                data.dossiers[netId] = { ...chooseNetConflicts(joined.dossier, joined.conflicts, choices), updatedAt: clock.now() };
                delete data.dossiers[otherId];
                if (data.cleanRetry) delete data.cleanRetry[otherId];
                // NPC posts keep their origin even if the user later joins the two circles.
                const migrate = author => {
                    if (author?.kind === 'npc' && author.netId === otherId) author.netId = netId;
                };
                for (const post of chat?.feed?.posts ?? []) {
                    migrate(post.author); migrate(post.original?.author);
                    for (const comment of post.comments ?? []) migrate(comment.author);
                }
                for (const person of [...Object.values(phone.contacts), ...(data.storyPeople ?? [])]) if (person.netId === otherId) person.netId = netId;
                return joined.conflicts;
            } });
            changed(netId);
            bus.emit('contact:changed', { source: 'nets' });
            return { netId, conflicts };
        },
        /** 把一个人挪到另一张网；不说哪张，就给 TA 新开一张。 */
        previewMoveContactToNet(contactId, netId = '') {
            inLife(place());
            if (!netId) return [];
            if (!own(appData().dossiers, netId)) throw missing();
            return moveContact({ contacts: store.getPhoneState().contacts, dossiers: appData().dossiers ?? {} }, contactId, netId).conflicts ?? [];
        },
        async moveContactToNet(contactId, netId = '', choices = {}) {
            const at = place(), target = netId || makeId('net', clock.now());
            inLife(at);
            await commit(at, { chat(data, phone) {
                if (netId && !own(data.dossiers, netId)) throw missing();
                let next;
                try { next = moveContact({ contacts: phone.contacts, dossiers: data.dossiers ?? {} }, contactId, target); }
                catch { throw new LiveError('not_found', '没有这个联系人'); }
                phone.contacts[contactId].netId = target;
                data.dossiers = next.dossiers;
                data.dossiers[target] = chooseNetConflicts(data.dossiers[target], next.conflicts, choices);
            } });
            changed(target);
            bus.emit('contact:changed', { contactId, source: 'nets' });
            return { netId: target };
        },
        /** 这张网里的人和别的网里的谁可能认识。只列出来给用户问，答过「不是」的不再列。 */
        matchNets(netId) {
            const data = appData(), saved = own(data.dossiers, netId);
            if (store.getLifeId() == null || !saved) return [];
            const net = normalizeDossier(saved), cards = cardsOf(net);
            const people = new Map(cards.flatMap(card => card.people).map(person => [person.name, { ...person, ...net.people[person.name] }]));
            for (const [name, row] of Object.entries(net.people)) if (!people.has(name)) people.set(name, { name, ...row });
            for (const { name } of net.cast) if (!people.has(name)) people.set(name, { name });
            return matchNets({ ...net, world: cards.map(card => card.world).join('\n'), people: [...people.values()] },
                store.getPhoneState().contacts, data.dossiers, { netId, cardKey: net.cardKeys[0] ?? '', denied: data.netDenied });
        },
        /** 用户说这两个人不在一张网里：记住，以后不问。row 是 matchNets 给的那一条。 */
        async denyNetMatch(row) {
            const at = place(), [clean] = normalizeNetDenied([row]);
            inLife(at);
            if (!clean) throw new LiveError('rejected', '没说是哪两个人');
            await commit(at, { chat(data) { data.netDenied = [...normalizeNetDenied(data.netDenied).filter(old => JSON.stringify(old) !== JSON.stringify(clean)), clean]; } });
        },
    };
}
