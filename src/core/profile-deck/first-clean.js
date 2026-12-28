// 首次清洗：一张卡一次请求，洗出联系人、世界观、关系、总览和群聊，一次写好卡层与这个开局。补全断掉的分区也走这里。
import { buildCleanRequest, FIRST_SECTIONS } from '../../memory/clean/prompt.js';
import { keepOld, parseClean } from '../../memory/clean/parse.js';
import { buildCleanPlanFromSelection, defaultBookNames } from '../../memory/clean-selection.js';
import { memoryWork } from '../../memory/notebook.js';
import { LiveError } from '../errors.js';
import { otherNetContacts } from './clean-net.js';
import { loadDossierKit } from './dossier-kit.js';
import { fromCard, mergeStoryPeople, sameName, writePersonas } from './first-write.js';
import { storyCursor } from './story-cursor.js';

const FIELD_NAMES = { description: '角色描述', personality: '性格', scenario: '场景', first_mes: '开场白', mes_example: '对话示例' };

export function createFirstClean(deck, sources, target, callModel) {
    const { host, store, clock, bus, getSettings, api } = deck;
    const { readBook, resolveSources, getStorySources } = sources;

    /** 选好的素材。没选过就按默认：角色卡字段、绑定的世界书、当前正文。 */
    async function pickSources(at, { selection = {}, retry }, warnings) {
        const story = getStorySources(at.contact, at.chatId, at.raw);
        if (retry) return resolveSources(retry.sources, at.raw, warnings, story);
        const catalog = api.getCardSourceCatalog(at.contact?.id);
        if (!catalog) throw new LiveError('rejected', '现在没有可整理的资料');
        const chosen = [...(selection.loreSelections?.keys?.() ?? Object.keys(selection.loreSelections ?? {}))].map(key => JSON.parse(key)[0]);
        const books = new Map(await Promise.all([...new Set([...defaultBookNames(catalog), ...chosen])].map(async name =>
            [name, name === catalog.embeddedBook?.name ? catalog.embeddedBook : await readBook(name)])));
        const plan = buildCleanPlanFromSelection({ ...catalog, storySources: catalog.storySources ?? story }, { ...selection, worldBookCache: books });
        return resolveSources(plan.sources, at.raw, warnings, story, books);
    }
    /** 有好几本世界书时标题带上书名，免得同名条目混在一起。 */
    function titled(list) {
        const many = new Set(list.map(item => item.source.book).filter(Boolean)).size > 1;
        return list.map(item => ({ ...item, title: many && item.source.book ? `${item.source.book === '__embedded__' ? '卡内世界书' : item.source.book} · ${item.title}` : FIELD_NAMES[item.title] ?? item.title }));
    }
    const oldOf = at => {
        const card = store.getPhoneState().cardFiles?.[at.key], own = at.appData()?.dossiers?.[at.netId];
        const mine = own?.cleanedAt ? own : card?.opening ?? {};
        return { card, own, data: {
            world: card?.world, relations: mine.relations, cast: mine.cast, groups: mine.groups, ifSetting: mine.ifSetting, prior: mine.prior,
            people: (card?.people ?? []).map(person => ({ ...person, brief: '', toUser: '', past: '', ...mine.people?.[person.name] })),
        } };
    };

    /** 先写卡层和人设，再写这个开局；后一步没写成，前一步退回去。 */
    async function save(at, kit, result, { retry, missing, apiRoute, refs, now, cursor }) {
        let next, backup, edited = [];
        await store.mutatePhone(phone => {
            at.check();
            const oldCard = phone.cardFiles?.[at.key], own = at.appData()?.dossiers?.[at.netId];
            next = kit.applyFirst({ card: oldCard, dossier: own, cardKey: at.key, netId: at.netId, name: at.name, fingerprint: at.fingerprint, cursor, now }, result);
            // 只补缺块：后来增补的世界观、更新读到的位置都不动
            if (retry && own) next.dossier = { ...next.dossier, worldExtra: own.worldExtra ?? [], cursor: own.cursor ?? null };
            backup = { card: structuredClone(oldCard), contacts: Object.values(phone.contacts).filter(contact => fromCard(contact, at)).map(contact => structuredClone(contact)) };
            (phone.cardFiles ??= {})[at.key] = next.card;
            edited = writePersonas(phone, { target: at, card: next.card, oldCard, placeData: result.placeData, sources: refs, apiRoute, missing, now });
        });
        try {
            await store.mutateChat(chat => {
                at.check();
                const cleanRetry = { ...chat.appData?.cleanRetry };
                if (missing.length) cleanRetry[at.netId] = { missing, chatId: String(at.chatId ?? ''), apiRoute, sources: refs }; else delete cleanRetry[at.netId];
                chat.appData = { ...chat.appData, dossiers: { ...chat.appData?.dossiers, [at.netId]: next.dossier }, cleanRetry,
                    storyPeople: mergeStoryPeople(chat.appData?.storyPeople, result.people.filter(person => !at.main || !sameName(person, at.main)), next.card, at.lifeId == null ? '' : at.netId),
                    ...(at.kind === 'world' && { worldPersonaOnly: true }) }; // 世界观在资料里，加人时不再往每个人身上抄
            }, at.lifeId ?? at.chatId);
        } catch (error) {
            const scope = at.lifeId == null ? store.story : store.scoped(at.lifeId);
            await scope.mutatePhone(phone => {
                if (phone.cardFiles?.[at.key]?.cleanedAt !== next.card.cleanedAt) return;
                if (backup.card) phone.cardFiles[at.key] = backup.card; else delete phone.cardFiles[at.key];
                for (const old of backup.contacts) if (phone.contacts[old.id]) {
                    for (const key of ['profileDeck', 'loreAuto', 'personaCard', 'city', 'citySource', 'cityType', 'climateCity', 'storyPlaces']) {
                        if (old[key] === undefined) delete phone.contacts[old.id][key]; else phone.contacts[old.id][key] = old[key];
                    }
                }
            }).catch(failure => deck.ctx.logger?.warn?.('[蓝图Live] 资料没写全，退回也没成', failure));
            throw error;
        }
        return { ...next, edited };
    }

    /**
     * options: { contactId, selection, apiRoute, signal, expectedChatId, estimateOnly, retry }。
     * estimateOnly 只算 token，不发请求。retry 只要缺的那几块。返回里的 netMatches 是别的网里可能认识的人，只提示不并。
     */
    return async function runFirstClean(options = {}) {
        const { signal, retry } = options, apiRoute = (options.apiRoute ?? retry?.apiRoute) === 'subapi' ? 'subapi' : 'main';
        const at = await target.open({ ...options, expectedChatId: options.expectedChatId ?? retry?.chatId });
        const rows = at.lifeId == null ? (host.getChat?.() ?? []) : [];
        const source = rows.map(row => [row?.mes,row?.swipe_id,row?.send_date]);
        const cursor = at.lifeId == null ? storyCursor(rows) : { floor: 0, serial: clock.now() };
        const warnings = [], picked = titled(await pickSources(at, options, warnings));
        at.check();
        const sections = retry?.missing ?? FIRST_SECTIONS;
        const request = buildCleanRequest({ settings: getSettings(), charName: at.name, sources: picked, sections });
        if (!request.messages.length) throw new LiveError('rejected', '没有选任何素材，没有可整理的内容');
        const estimate = { inputTokens: request.tokens, segments: request.segments.length, sources: request.sources.length };
        if (options.estimateOnly) return { estimate, warnings };
        const kit = await loadDossierKit();
        at.check();

        const { text, truncated } = await memoryWork(bus, 'clean', () => callModel({ messages: request.messages, apiRoute, signal }));
        at.check();
        if (at.lifeId == null && JSON.stringify((host.getChat?.() ?? []).slice(0,source.length).map(row => [row?.mes,row?.swipe_id,row?.send_date])) !== JSON.stringify(source)) throw new LiveError('rejected','整理期间原正文已修改，请重试');
        const old = oldOf(at);
        const parsed = parseClean(text, { ...request, sections, truncated, main: at.main, holders: at.holders, userNames: at.userNames,
            known: retry ? old.data.people.filter(person => !at.holders.includes(person.name)) : [], parseGraph: kit.parseGraph });
        if (!parsed.hasAny) throw new LiveError('empty', truncated ? '回复刚开头就断了，原来的资料没动' : '模型没有给出可用的资料，原来的没动', { route: apiRoute });
        // 补全时没要的几块、断掉的几块都沿用旧的
        const skipped = FIRST_SECTIONS.filter(key => !sections.includes(key));
        const { result } = keepOld({ ...parsed, incomplete: [...parsed.incomplete, ...skipped] }, old.data);
        const { missing } = parsed;
        warnings.push(...parsed.warnings);

        const now = clock.now(), refs = picked.map(item => item.source);
        const { dossier, card, edited } = await save(at, kit, result, { retry, missing, apiRoute, refs, now, cursor });
        if (edited.length) warnings.push(`${edited.join('、')}的人设你改过，没有覆盖`);
        const known = Object.values(store.getPhoneState().contacts).filter(contact => fromCard(contact, at));
        const people = result.people.filter(person => (!at.main || !sameName(person, at.main)) && !known.some(contact => sameName(contact, person)));
        const netMatches = at.lifeId == null ? [] : kit.matchNets(result, otherNetContacts(store.getPhoneState().contacts, at.netId), at.appData().dossiers, { netId: at.netId, cardKey: at.key, denied: at.appData().netDenied });
        bus.emit('profile-deck:changed', { contactId: at.contact?.id ?? null });
        bus.emit('contact:changed', { contactId: at.contact?.id ?? null, source: 'clean' });
        return { dossier, card, netId: at.netId, netMatches, contactId: at.contact?.id ?? null, people: people.map(({ name, aliases, brief }) => ({ name, aliases, brief })), groups: dossier.groups, warnings, missing, worldCard: at.kind === 'world', estimate };
    };
}
