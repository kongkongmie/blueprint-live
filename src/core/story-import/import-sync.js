import { isHolderName } from '../card-contacts.js';
import { sameStoryChat, storyChatKey } from '../story-chat-key.js';
import { settleByNotice, storyPayload } from '../../memory/story-media.js';
import { displayTimeOf, planImport, scanChat } from '../../memory/story-import.js';
import { mergedPeople, ownHandles, readNameCards, storyPersonId } from '../../memory/story-names.js';
import { createThread, makeId } from '../../storage/schema.js';
import { newId } from '../uuid.js';

const EMPTY = Object.freeze({ added: 0, updated: 0, removed: 0, pending: 0 });

/** 通知条用的一句话（界面直接用，不要自己拼）。 */
export function describeStoryImport(p) {
    const k = p.messages?.length ?? 0;
    if (p.phoneMatchId) return `正文第 ${p.floor} 楼出现了『${p.senderName}』的 ${k} 条手机消息，要并入你手机里的『${p.senderName}』吗？`;
    if (p.groupName) return `正文第 ${p.floor} 楼出现了群聊『${p.groupName}』的 ${k} 条手机消息${p.floorMode ? '，等待匹配已建的群和发言人' : '（群聊 P4 开放，先收在这里）'}`;
    return `正文第 ${p.floor} 楼出现了『${p.senderName}』的 ${k} 条手机消息，要新建联系人并导入吗？`;
}

function importedOf(view, storyKey) {
    const out = [];
    for (const [threadId, t] of Object.entries(view.threads ?? {})) {
        for (const m of t.hotMessages ?? []) {
            if (m.origin === 'story_regex21' && m.storyImportRef && m.storyImportRef.storyKey === storyKey) out.push({ threadId, msgId: m.id, ref: m.storyImportRef, text: m.text ?? '' });
        }
    }
    return out;
}

function buildMessage(item, contact, now, n) {
    return {
        id: makeId('msg', now + n), from: item.mine ? 'me' : contact.id, kind: 'text', text: item.text,
        createdAt: now + n, displayTime: displayTimeOf(item.time), deliveryState: 'sent', visibility: 'private', markedForStory: false,
        origin: 'story_regex21', ...(item.time ? { storyTime: item.time } : {}),
        storyImportRef: { floor: item.floor, sendDate: item.sendDate, swipeId: item.swipeId, lineIndex: item.lineIndex, chatId: item.chatId, storyKey: item.storyKey },
    };
}

export function createImportSync(context, people, { importsAt }) {
    const { ctx, host, store, kernel, clock, bus, getComposedState } = context;
    const { userNamesOf, settlePeople, candidates, visibleIn, phoneTwinOf } = people;
    let running = null;
    let again = false;

    async function syncOnce() {
        if (!kernel.isEnabled() || !ctx.isStoryChat()) return EMPTY;
        const chatId = host.getChatId?.();
        const home = host.getHomeChatRef?.();
        const storyKey = storyChatKey(home);
        if (!storyKey) return EMPTY;
        let view = getComposedState(chatId);
        const rows = host.getChat?.() ?? [];
        const cards = readNameCards(rows);
        const userNames = userNamesOf(view);
        const st = ctx.floor.status();
        if (st.unsupportedGroup) return EMPTY;
        const floorMode = st.gated;
        const scan = scanChat(rows, { userNames: [...userNames, ...ownHandles(cards, userNames)], withSystem: floorMode });
        for (const it of scan) Object.assign(it, { chatId, storyKey });
        const items = scan.filter(it => (!floorMode || it.floor === st.latestIndex) && (it.group || !isHolderName(view, it.peer)));
        if (floorMode) {
            // 生成途中或本楼写不进去：先不认人，免得把路人误报成待确认
            if (st.generating || (st.readOnly && !st.historical)) return { ...EMPTY, pending: (view.pendingStoryImports ?? []).filter(p => p.status === 'pending').length };
            view = await settlePeople(view, chatId, cards, items, userNames, rows);
            if (!kernel.isEnabled() || !sameStoryChat(home, host.getHomeChatRef?.())) return EMPTY;
        }
        const names = view.appData?.storyNames ?? {};
        const onRow = importsAt(st.latestIndex);
        const merged = mergedPeople(names, storyChatKey(host.getHomeChatRef?.()));
        const personOf = name => {
            const known = names[name];
            const id = known?.as === 'nick' ? known.of : storyPersonId(storyChatKey(host.getHomeChatRef?.()), name);
            return merged[id] ?? id;
        };
        const identity = item => {
            if (item.group) {
                const all = (ctx.floor.api.view({ floorIndex: st.latestIndex })?.threads ?? []).filter(g => g.id?.startsWith('floor-group:'));
                const named = all.filter(g => g.name === item.group);
                const groups = named.length ? named : all.filter(g => g.formerNames?.includes(item.group));
                if (groups.length !== 1) return null;
                const group = groups[0];
                // 本楼已经收进来的话，说话的人后来被移出群也照样认得
                const spoke = onRow.filter(m => m.threadId === group.id && !['me', group.id].includes(m.from)).map(m => m.from);
                const members = [...new Set([...group.participantIds, ...spoke])].filter(id => names[item.sender] ? id === personOf(item.sender) : view.contacts[id]?.name === item.sender);
                if (!item.mine && !item.system && members.length !== 1) return null;
                return { ...group, senderId: item.mine ? 'me' : item.system ? group.id : members[0] };
            }
            if (names[item.peer]) return view.contacts[personOf(item.peer)] ?? null;
            const matches = candidates(view, chatId, item.peer);
            return matches.length === 1 && visibleIn(chatId)(matches[0]) ? matches[0] : null;
        };
        const prevPending = view.pendingStoryImports ?? [];
        const plan = planImport({
            scan: items, contacts: view.contacts, isVisible: visibleIn(chatId),
            existing: { imported: floorMode ? [] : importedOf(view, storyKey), pending: prevPending },
            ...(floorMode ? { resolveContact: identity } : {}),
        });
        for (const p of plan.pending) {
            if (floorMode) p.floorMode = true;
            if (p.groupName || p.status !== 'pending') continue;
            if (floorMode) {
                p.identityChoices = Object.values(view.contacts).filter(c => c.kind !== 'group'
                    && (visibleIn(chatId)(c) || c.personaSource === 'phone'))
                    .map(({ id, name, remark }) => ({ id, name, remark }));
                continue;
            }
            const twin = phoneTwinOf(view.contacts, p.senderName, chatId);
            if (twin) p.phoneMatchId = twin.id; else delete p.phoneMatchId;
        }
        if (floorMode) {
            const mine = plan.add.splice(0).map(({ item, contact }) => {
                const m = buildMessage(item, contact, clock.now(), item.lineIndex);
                const old = onRow.find(x => x.storyImportRef?.lineIndex === item.lineIndex);
                const payload = item.system ? { kind: 'system_note', text: item.text } : storyPayload(item.text, item.mine ? host.getUserName?.() || '你' : `「${item.sender}」`);
                delete m.text;
                return { ...m, ...payload, id: old?.id ?? 'r21-' + newId(),
                    threadId: contact.id, speaker: item.sender, storyIdentity: item.peer, ...(contact.senderId ? { from: contact.senderId, visibility: 'group', threadName: contact.name } : {}) };
            });
            mine.forEach((m, i) => {
                if (m.kind === 'system_note') settleByNotice(mine.slice(0, i).filter(x => x.threadId === m.threadId), m.text);
            });
            // 占位只是暂时不可见，早已导入本楼的消息也留在原路径。
            const hidden = onRow.filter(message => view.hiddenCardIds?.has(message.threadId));
            await ctx.floor.importStory([...mine, ...hidden].sort((a, b) => a.storyImportRef.lineIndex - b.storyImportRef.lineIndex));
        }
        const pendingChanged = JSON.stringify(plan.pending) !== JSON.stringify(prevPending);
        const phoneChanged = plan.add.length || plan.update.length || plan.remove.length;
        if (!pendingChanged && !phoneChanged) return { ...EMPTY, pending: prevPending.filter(p => p.status === 'pending').length };
        if (!kernel.isEnabled() || !sameStoryChat(home, host.getHomeChatRef?.())) return EMPTY; // 扫的过程中被关 / 切走：放弃

        if (phoneChanged) {
            const now = clock.now();
            await store.mutatePhone(p => {
                if (!sameStoryChat(home, host.getHomeChatRef?.())) return;
                for (const r of plan.remove) {
                    const t = p.threads?.[r.threadId];
                    if (t) t.hotMessages = t.hotMessages.filter(m => m.id !== r.msgId);
                }
                for (const u of plan.update) {
                    const m = p.threads?.[u.threadId]?.hotMessages.find(x => x.id === u.msgId);
                    if (!m) continue;
                    m.text = u.text;
                    if (u.ref) m.storyImportRef = { ...u.ref, chatId, storyKey };
                }
                plan.add.forEach(({ item, contact }, n) => {
                    (p.threads[contact.id] ??= createThread(contact.id)).hotMessages.push(buildMessage(item, contact, now, n));
                });
            });
            for (const tid of new Set([...plan.add.map(a => a.contact.id), ...plan.update.map(u => u.threadId), ...plan.remove.map(r => r.threadId)])) bus.emit('message:updated', { threadId: tid, source: 'story_regex21' });
        }
        if (pendingChanged) {
            const known = new Set(prevPending.map(p => p.id));
            await store.mutateChat(s => { if (sameStoryChat(home, host.getHomeChatRef?.())) s.pendingStoryImports = structuredClone(plan.pending); }, chatId);
            const fresh = plan.pending.filter(p => p.status === 'pending' && !known.has(p.id));
            bus.emit('story-import:changed', { pending: plan.pending.filter(p => p.status === 'pending').length, notices: fresh.map(p => ({ id: p.id, text: describeStoryImport(p) })) });
        } else bus.emit('story-import:changed', { pending: prevPending.filter(p => p.status === 'pending').length, notices: [] });
        return { added: plan.add.length, updated: plan.update.length, removed: plan.remove.length, pending: plan.pending.filter(p => p.status === 'pending').length };
    }

    /** 串行 + 合并：同时来多个事件只多跑一轮。返回各轮累计的变更数（pending 为最后一轮的待确认数）。 */
    function sync() {
        if (running) { again = true; return running; }
        running = (async () => {
            const total = { ...EMPTY };
            do {
                again = false;
                const r = await syncOnce();
                total.added += r.added; total.updated += r.updated; total.removed += r.removed; total.pending = r.pending;
            } while (again && kernel.isEnabled());
            running = null; // 与最后一次 again 检查之间没有 await：不会漏掉这一刻到达的新请求
            return total;
        })();
        const mine = running;
        mine.catch(() => {}).finally(() => { if (running === mine) running = null; }); // 出错时也要放开
        return mine;
    }

    return sync;
}
