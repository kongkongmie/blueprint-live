// data 上的资料接口：读一张网的资料、手改一项、写入勾选的更新、从卡的底稿起步。首次清洗和更新清洗的请求在 profile-deck/。
import { currentHome } from '../../storage/contact-saves.js';
import { derivePersonaText } from '../../memory/card-cleaner.js';
import { effectiveCardKind, matchesPerson } from '../../memory/card-kind.js';
import { LiveError } from '../errors.js';
import { editDossier } from './edit.js';
import { applyFirst, applyUpdate, currentOf } from './merge.js';
import { createNetsApi } from './nets-api.js';
import { parsePath } from './paths.js';
import { nameFinder } from './people-names.js';
import { cardKeyOf, MAIN_NET, nameKey, normalizeCardFile, normalizeDossier } from './schema.js';
import { createDossierWriter } from './write.js';

const own = (object, key) => key && Object.hasOwn(object ?? {}, key) ? object[key] : undefined;

/** 资料里的人放进「还没加上」的名单。用户说过不要的继续不要。 */
function addPeople(appData, people, netId, cardLayer = false) {
    const list = appData.storyPeople ??= [];
    for (const { name, aliases = [], core = '', brief = '' } of people) {
        const saved = list.find(row => (row.netId || MAIN_NET) === netId && (matchesPerson(name, row) || matchesPerson(row.name, { name, aliases })));
        const next = { name, aliases, brief: brief || saved?.brief || '卡里的人', ...(!cardLayer && { text: core || brief || saved?.text || '' }), ...(netId !== MAIN_NET && { netId }) };
        if (saved) { Object.assign(saved, next); if (cardLayer) delete saved.text; } else list.push(next);
    }
}

/** 基础人设改了，还照着旧原文的联系人跟着换；自己另外改过人设的不动。 */
function syncPersona(phone, { key, name, before, after }) {
    for (const contact of Object.values(phone.contacts)) {
        if (![cardKeyOf(contact.homeChat), contact.cardAvatar].includes(key) || ![contact.name, ...(contact.aliases ?? [])].some(alias => nameKey(alias) === nameKey(name))) continue;
        const card = contact.profileDeck?.cards?.find(item => item.id === 'card-persona');
        if (card?.content.trim() === before) {
            card.content = after;
            contact.personaCard = derivePersonaText(contact.profileDeck) ?? after;
        } else if (!card && before && contact.personaCard?.trim() === before) contact.personaCard = after;
    }
}

export function createDossierApi(ctx) {
    const { host, store, bus, clock } = ctx;
    const writer = createDossierWriter(ctx), { place, appData, commit } = writer;
    const hostCard = () => store.getLifeId() == null ? cardKeyOf(currentHome(host)) : '';

    /** 没指明是哪张网：同层就是 main；人生里只有一张时就是那张，几张时要说清。 */
    function netOf(netId) {
        if (store.getLifeId() == null) return MAIN_NET;
        const ids = Object.keys(appData().dossiers ?? {});
        return netId || (ids.length === 1 ? ids[0] : '');
    }
    const keysOf = dossier => dossier.cardKeys.length ? dossier.cardKeys : [hostCard()].filter(Boolean);
    const cardsOf = (dossier, phone = store.getPhoneState()) => keysOf(dossier).flatMap(key => own(phone?.cardFiles, key) ? [{ key, ...normalizeCardFile(phone.cardFiles[key]) }] : []);
    const changed = netId => { bus.emit('dossier:changed', { netId }); bus.emit('profile-deck:changed', { contactId: null }); };

    function getDossier(netId) {
        const id = netOf(netId), dossier = normalizeDossier(own(appData().dossiers, id)), cards = cardsOf(dossier);
        // canStart：这个开局还没有资料，但这张卡洗过，可以直接从底稿起步
        return { netId: id, dossier, cards, canStart: store.getLifeId() == null && !dossier.cleanedAt && cards.some(card => card.cleanedAt > 0) };
    }

    return {
        getDossier,
        /**
         * 手改一项，路径见 paths.js。世界观和基础人设写进卡层（所有开局共用），其余写进这张网。
         * 并过网的有几张卡：改世界观要用 cardKey 说明改哪张，不说就是第一张。
         */
        async updateDossier(netId, path, value, { cardKey } = {}) {
            const at = place(), id = netOf(netId), { head, name, field } = parsePath(path);
            const cardLayer = head === 'world' || (head === 'people' && ['core', 'aliases'].includes(field));
            if (at.lifeId != null && !own(appData().dossiers, id)) throw new LiveError('rejected', '先整理一次资料，再来改');
            const pick = (dossier, phone) => {
                const keys = keysOf(dossier), holds = key => (own(phone.cardFiles, key)?.people ?? []).some(person => matchesPerson(name, person));
                return keys.includes(cardKey) ? cardKey : (head === 'people' && keys.find(holds)) || keys[0];
            };
            const edit = (phone, data) => {
                const dossier = normalizeDossier(own(data.dossiers, id)), key = pick(dossier, phone);
                if (cardLayer && !key) throw new LiveError('rejected', '这段聊天没有对应的角色卡');
                try { return { key, ...editDossier({ card: own(phone.cardFiles, key), dossier }, path, value) }; }
                catch (error) { throw error instanceof TypeError ? new LiveError('rejected', error.message) : error; }
            };
            await commit(at, {
                ...(cardLayer && { phone(phone, data) {
                    const { key, card } = edit(phone, data), old = normalizeCardFile(own(phone.cardFiles, key));
                    (phone.cardFiles ??= {})[key] = { ...card, name: card.name || (at.lifeId == null ? currentHome(host)?.charName : '') || '' };
                    if (field !== 'core') return;
                    const real = nameFinder(card.people)(name), core = list => list.find(person => nameKey(person.name) === nameKey(real))?.core ?? '';
                    syncPersona(phone, { key, name: real, before: core(old.people), after: core(card.people) });
                } }),
                chat(data, phone) {
                    (data.dossiers ??= {})[id] = { ...edit(phone, data).dossier, updatedAt: clock.now() };
                },
            });
            changed(id);
            return getDossier(id);
        },
        /**
         * 写入更新清洗里勾选的几条。plan 是 runUpdateClean 给的；期间又整理过一遍就整份作废，只是某一条被改过就跳过那一条。
         * 一条都没勾也算看过了，下次从新的地方读起。返回 { applied, skipped }，都是编号。
         */
        async applyUpdateClean(plan, ids = []) {
            const at = place(), id = plan?.netId ?? netOf();
            if (!Array.isArray(plan?.changes) || (plan.lifeId !== undefined && plan.lifeId !== at.lifeId)
                || (plan.chatId != null && String(plan.chatId) !== String(at.chatId))) throw new LiveError('rejected', '当前聊天已切换，请重新打开');
            const out = await commit(at, { chat(data, phone) {
                const dossier = own(data.dossiers, id) && normalizeDossier(data.dossiers[id]);
                if (!dossier || (plan.base && (dossier.cleanedAt !== plan.base.cleanedAt || JSON.stringify(dossier.cardKeys) !== JSON.stringify(plan.base.cardKeys)))) {
                    throw new LiveError('rejected', '资料刚刚整理过，请重新更新一次');
                }
                const cards = cardsOf(dossier, phone), wanted = plan.changes.filter(change => ids.includes(change.id));
                const fresh = wanted.filter(change => currentOf(dossier, cards, change) === change.before);
                const next = applyUpdate(dossier, fresh, fresh.map(change => change.id), clock.now());
                data.dossiers[id] = { ...next, cursor: plan.cursor === undefined ? next.cursor : normalizeDossier({ cursor: plan.cursor }).cursor };
                addPeople(data, fresh.filter(change => change.kind === 'person' && change.value.core !== undefined).map(({ value }) => ({ ...value, brief: value.brief || '剧情里新出场的人' })), id);
                return { applied: fresh.map(change => change.id), skipped: wanted.filter(change => !fresh.includes(change)).map(change => change.id) };
            } });
            changed(id);
            if (out.applied.length) bus.emit('contact:changed', { source: 'clean' });
            return out;
        },
        /** 新开局、卡已经洗过：不发请求，关系、总览、群从这张卡最近一次整理的底稿起步，卡里的人进名单等用户勾。 */
        async startFromCardFile() {
            const at = place(), key = hostCard();
            if (at.lifeId != null) throw new LiveError('rejected', '人生里请直接整理');
            const dossier = await commit(at, { chat(data, phone) {
                const card = own(phone.cardFiles, key) && normalizeCardFile(phone.cardFiles[key]), old = normalizeDossier(own(data.dossiers, MAIN_NET));
                if (!card?.cleanedAt) throw new LiveError('rejected', '这张卡还没整理过');
                if (old.cleanedAt) throw new LiveError('rejected', '这个开局已经有资料了');
                const { people, ...opening } = card.opening;
                const next = applyFirst({ card, dossier: old, cardKey: key, name: card.name, now: clock.now() }, { ...opening, people: Object.entries(people).map(([name, row]) => ({ name, ...row })) }).dossier;
                (data.dossiers ??= {})[MAIN_NET] = next;
                addPeople(data, card.people, MAIN_NET, true);
                if (effectiveCardKind(data) === 'world') data.worldPersonaOnly = true; // 世界观在资料里，加人时不往每个人身上抄
                return next;
            } });
            changed(MAIN_NET);
            bus.emit('contact:changed', { source: 'clean' });
            return { netId: MAIN_NET, dossier, groups: dossier.groups };
        },
        ...createNetsApi(ctx, writer, { cardsOf, changed }),
    };
}
