import { knownMessage } from './bond/state.js';
// 三层可见性裁剪器。不是靠提示词叮嘱，而是在组装请求前物理过滤：
// 所有提示词 / Live近况 / 第三方 promptContext 必须经过 selectVisibleContext。
// scope：
//   { kind:'dm', contactId }                     单聊：公共 + 仅限 A 的私密 + A 的关系
//   { kind:'group', groupId, memberIds }         群聊：只带公共 + 群线程 + 成员间关系短句
//   { kind:'batch' }                             多人合批：只带公共，联系人只剩公开简介
//   { kind:'story', mode, presentContactIds?, currentChatId? }   Live近况：公共 + 在场联系人的私密（跨卡仅限 homeChat === currentChatId）；平行陪伴只放逐条勾选项
// 返回深拷贝，调用方改它不会污染存档。
import { chronicleHomeChatId, isContactHomeChat, sameStoryChat, isPhoneChronicle } from './state-view.js';

const clone = v => (v === undefined ? v : structuredClone(v));

export function selectVisibleContext(state, scope) {
    const agreements = state.agreements ?? [];
    const chronicles = (state.chronicles ?? []).filter(c => c.status === 'active');
    const contacts = state.contacts ?? {};
    const threads = state.threads ?? {};
    const out = { contacts: {}, threads: {}, agreements: [], chronicles: [], softSummaries: [] };

    switch (scope.kind) {
        case 'dm': {
            const id = scope.contactId;
            if (contacts[id]) out.contacts[id] = clone(contacts[id]);
            if (threads[id]) out.threads[id] = clone(threads[id]);
            for (const [gid, thread] of Object.entries(threads)) {
                if (thread.kind === 'group' && thread.participantIds?.includes(id)) out.threads[gid] = clone(thread);
            }
            // TA 在的群：群里说定的事、群里发生的事，TA 都知道；反过来私聊的不进群
            const rooms = new Map(Object.values(out.threads).filter(t => t.kind === 'group' && t.id !== id).map(t => [t.id, t.name || '群聊']));
            const fromRoom = (item, room) => ({ ...clone(item), text: `群「${rooms.get(room)}」：${item.text}` });
            out.agreements = agreements.flatMap(a => (rooms.has(a.withContactId) ? [fromRoom(a, a.withContactId)]
                : a.visibility === 'public' || (a.visibility === 'private' && a.withContactId === id && (!a.homeChat || sameStoryChat(a.homeChat, contacts[id]?.homeChat))) ? [clone(a)] : []));
            // 纯手机好友与正文世界互不相通：纯手机好友只看自己知道的纪事；卡来源联系人看不到纯手机好友的公开纪事
            const phoneTarget = contacts[id]?.personaSource === 'phone';
            out.chronicles = chronicles.flatMap(c => {
                if (c.knowerIds?.includes(id)) return !c.homeChat || sameStoryChat(c.homeChat, contacts[id]?.homeChat) ? [clone(c)] : [];
                const room = c.knowerIds?.find(key => rooms.has(key));
                if (room) return [fromRoom(c, room)];
                return c.visibility === 'public' && !phoneTarget && !isPhoneChronicle(c, contacts) ? [clone(c)] : [];
            });
            out.softSummaries = (threads[id]?.softSummaries ?? []).map(clone);
            break;
        }
        case 'group': {
            const members = new Set(scope.memberIds ?? []);
            for (const id of members) {
                const c = contacts[id];
                if (!c) continue;
                const copy = clone(c);
                delete copy.userPersona;
                copy.relationships = { toUser: copy.relationships?.toUser ?? '', toOthers: Object.fromEntries(Object.entries(copy.relationships?.toOthers ?? {}).filter(([k]) => members.has(k))) };
                out.contacts[id] = copy;
            }
            if (threads[scope.groupId]) out.threads[scope.groupId] = clone(threads[scope.groupId]);
            out.agreements = agreements.filter(a => a.visibility === 'public').map(clone);
            out.chronicles = chronicles.filter(c => c.visibility === 'public').map(clone);
            break;
        }
        case 'batch': {
            for (const [id, c] of Object.entries(contacts)) out.contacts[id] = { id, name: c.name, remark: c.remark };
            out.agreements = agreements.filter(a => a.visibility === 'public').map(clone);
            out.chronicles = chronicles.filter(c => c.visibility === 'public').map(clone);
            break;
        }
        case 'story': {
            const rawPresent = scope.presentContactIds ?? Object.keys(contacts);
            const present = new Set(scope.currentChatId != null
                ? rawPresent.filter(id => contacts[id] && isContactHomeChat(contacts[id], scope.currentHome === undefined ? scope.currentChatId : scope.currentHome))
                : rawPresent);
            for (const id of present) if (contacts[id]) {
                out.contacts[id] = clone(contacts[id]);
                delete out.contacts[id].userPersona;
            }
            const parallel = scope.mode === 'parallel';
            if (!parallel) {
                out.agreements = agreements.filter(a => a.visibility === 'public' || (a.visibility === 'private' && present.has(a.withContactId) && (scope.currentHome === undefined || sameStoryChat(a.homeChat ?? contacts[a.withContactId]?.homeChat, scope.currentHome)))).map(clone);
            }
            out.chronicles = chronicles.filter(c => {
                if (parallel && !c.parallelAllowedInStory) return false;
                if (isPhoneChronicle(c, contacts)) return false; // 纯手机好友的纪事（哪怕 public）不进任何正文
                if (scope.currentChatId != null) {
                    const home = chronicleHomeChatId(c, contacts);
                    if (scope.currentHome !== undefined) {
                        const owner = contacts[c.knowerIds?.[0] ?? c.sourceThreadId];
                        if (home && (!sameStoryChat(c.homeChat ?? owner?.homeChat, scope.currentHome)
                            || String(home) !== String(scope.currentHome?.chatId))) return false;
                    } else if (home && home !== scope.currentChatId) return false;
                }
                return c.visibility === 'public' || (c.knowerIds ?? []).some(k => present.has(k));
            }).map(clone);
            break;
        }
        default:
            throw new TypeError(`未知可见性作用域：${scope.kind}`);
    }
    for (const t of Object.values(out.threads)) {
        if (t.hotMessages) t.hotMessages = t.hotMessages.filter(knownMessage);
        delete t.bond;
        delete t.bondSince;
    }
    return out;
}
