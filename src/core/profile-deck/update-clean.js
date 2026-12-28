// 更新清洗：用户点了才跑。读上次之后的新剧情，只给出前后对比，不写存档；勾选写入归 applyUpdateClean。
import { buildCleanRequest, currentText, UPDATE_SECTIONS } from '../../memory/clean/prompt.js';
import { parseClean } from '../../memory/clean/parse.js';
import { memoryWork } from '../../memory/notebook.js';
import { LiveError } from '../errors.js';
import { sameStoryChat } from '../state-view.js';
import { loadDossierKit } from './dossier-kit.js';
import { storyCursor, storySince } from './story-cursor.js';

const MIN_FLOORS = 6; // 设置里的正文楼数是给聊天用的，更新时至少读几楼

export function createUpdateClean(deck, target, callModel) {
    const { host, store, clock, bus, getSettings, getComposedState } = deck;

    /** 人生没有正文，新剧情就是手机纪事；游标记时间。 */
    function lifeSince(cursor, netId) {
        const phone = store.getPhoneState();
        const inNet = id => phone.contacts[id]?.netId === netId || (phone.groups?.[id]?.participantIds?.length > 0 && phone.groups[id].participantIds.every(member => phone.contacts[member]?.netId === netId));
        const rows = (phone.chronicles ?? []).filter(row => {
            const ids = [...new Set([row.sourceThreadId, ...(row.knowerIds ?? [])].filter(Boolean))];
            return row.status === 'active' && (row.createdAt ?? 0) > (cursor?.serial ?? 0) && ids.length > 0 && ids.every(inNet);
        });
        return rows.length ? [{ title: '最近发生的事', content: rows.map(row => row.text).join('\n') }] : [];
    }

    /** options: { netId, apiRoute, signal, expectedChatId, estimateOnly }。返回 { netId, changes, cursor, … }，或 { empty: true }。 */
    return async function runUpdateClean(options = {}) {
        const at = await target.open(options), apiRoute = options.apiRoute === 'subapi' ? 'subapi' : 'main';
        const own = at.appData()?.dossiers?.[at.netId];
        if (!own?.cleanedAt) throw new LiveError('rejected', '这个开局还没有资料，先整理一次');
        const rules = getSettings().rules.storyHistory;
        const rows = at.lifeId == null ? (host.getChat?.() ?? []).filter(row => row?.chatId == null || String(row.chatId) === String(at.chatId)) : [];
        const sources = at.lifeId != null ? lifeSince(own.cursor, at.netId) : storySince(rows, own.cursor, {
            history: { ...rules, historyFloors: Math.max(MIN_FLOORS, rules.historyFloors) }, metadata: host.getChatMetadata?.(at.chatId), chatId: at.chatId, clean: host.cleanStory,
        });
        const base = { changes: [], cursor: own.cursor ?? null, netId: at.netId, chatId: at.chatId, lifeId: at.lifeId, warnings: [] };
        if (!sources.length) return { ...base, empty: true, message: '上次整理之后还没有新剧情' };
        const cursor = at.lifeId == null ? storyCursor(rows) : { floor: 0, serial: clock.now() };

        const kit = await loadDossierKit();
        at.check();
        const phone = store.getPhoneState(), files = (own.cardKeys?.length ? own.cardKeys : [at.key]).map(key => phone.cardFiles?.[key]).filter(Boolean);
        // 并过网的有好几张卡，世界观和人合起来对照
        const card = { ...files[0], world: files.map(file => file.world).filter(Boolean).join('\n'), people: files.flatMap(file => file.people ?? []) };
        const known = [...card.people, ...Object.values(getComposedState().contacts).filter(contact => !contact.isBrain && contact.kind !== 'group'
            && (at.lifeId != null ? contact.netId === at.netId : sameStoryChat(contact.homeChat, at.home))).filter(contact => !at.holders.includes(contact.name))]
            .map(({ name, aliases }) => ({ name, aliases: aliases ?? [] }));
        const names = [...new Set(known.map(person => person.name))];
        const request = buildCleanRequest({ settings: getSettings(), charName: at.name, sources, current: currentText(kit.resolveDossier({ phone, appData: at.appData(), contact: { ...at.contact, netId: at.netId } }), names) });
        if (!request.messages.length) return { ...base, empty: true, message: '上次整理之后还没有新剧情' };
        const estimate = { inputTokens: request.tokens, segments: request.segments.length, sources: request.sources.length };
        if (options.estimateOnly) return { ...base, estimate };

        const { text, truncated } = await memoryWork(bus, 'clean', () => callModel({ messages: request.messages, apiRoute, signal: options.signal }));
        at.check();
        const result = parseClean(text, { ...request, sections: UPDATE_SECTIONS, truncated, updating: true, known, holders: at.holders, userNames: at.userNames, parseGraph: kit.parseGraph });
        if (!result.hasAny && truncated) throw new LiveError('empty', '回复刚开头就断了，资料没动', { route: apiRoute });
        const plan = kit.planUpdate(own, result, card);
        // 断在半路的，写完的几条照样能勾；游标不动，下次还从这里读
        return { ...base, ...plan, changes: plan.changes ?? [], cursor: truncated ? base.cursor : cursor, truncated, estimate, warnings: result.warnings,
            ...(!plan.changes?.length && { message: '新剧情里没有要改的资料' }) };
    };
}
