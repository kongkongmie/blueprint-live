// api 子模块：正文正则 21「手机消息」隔离导入（规则与解析见 memory/story-import.js 顶部注释，契约见 架构\02 §八）。
// 只读当前正文（host.getChat），写手机消息只经 store.mutatePhone、写待确认只经 store.mutateChat（都是串行写队列）。
// 总开关关：模块不激活、不监听、不扫描、不写盘；写类 api 直接拒绝（读待确认列表不受限）。
// 监听只用 MESSAGE_RECEIVED / SWIPED / DELETED / EDITED / CHAT_CHANGED / GENERATION_ENDED，不碰 GENERATION_STARTED（那个只归预设桥）。
import { newId } from './uuid.js';
import { FLOOR_KEY } from '../storage/floor-replay.js';
import { settleByNotice, storyPayload } from '../memory/story-media.js';
import { displayTimeOf, pendingIdOf, planImport, scanChat } from '../memory/story-import.js';
import { describeStoryNames, mergedPeople, ownHandles, readNameCards, resolveStoryNames, storyPersonId } from '../memory/story-names.js';
import { removeContact } from '../storage/contact-saves.js';
import { renderTemplate, resolvePrompt } from '../memory/prompts.js';
import { createContact, createThread, makeId } from '../storage/schema.js';
import { currentHome } from '../storage/contact-saves.js';
import { createContactIdFor, requireWritableFloor } from './api-contacts.js';
import { LiveError } from './errors.js';
import { isContactHomeChat, isStoryLinkedPhone } from './state-view.js';

const EMPTY = Object.freeze({ added: 0, updated: 0, removed: 0, pending: 0 });

/** 通知条用的一句话（界面直接用，不要自己拼）。 */
export function describeStoryImport(p) {
    const k = p.messages?.length ?? 0;
    if (p.phoneMatchId) return `正文第 ${p.floor} 楼出现了『${p.senderName}』的 ${k} 条手机消息，要并入你手机里的『${p.senderName}』吗？`;
    if (p.groupName) return `正文第 ${p.floor} 楼出现了群聊『${p.groupName}』的 ${k} 条手机消息${p.floorMode ? '，等待匹配已建的群和发言人' : '（群聊 P4 开放，先收在这里）'}`;
    return `正文第 ${p.floor} 楼出现了『${p.senderName}』的 ${k} 条手机消息，要新建联系人并导入吗？`;
}

export function createStoryImportModule(ctx) {
    const { host, store, kernel, clock, bus, getComposedState, logger } = ctx;
    let offs = [];
    let running = null;
    let again = false;

    const contactIdFor = createContactIdFor(ctx);
    /** 正文手机消息的可匹配联系人：属于本正文的，或用户在本对话里建 / 确认过的纯手机好友。 */
    const visibleIn = chatId => c => isContactHomeChat(c, chatId) || isStoryLinkedPhone(c, chatId);
    /** 手机里已有、但还没和本对话绑定的同名纯手机好友（只提示，不自动吞）。 */
    const phoneTwinOf = (contacts, name, chatId) => Object.values(contacts).find(c => c.personaSource === 'phone' && !isStoryLinkedPhone(c, chatId) && (c.name === name || (c.remark && c.remark === name)));
    const userNamesOf = view => [host.getUserName?.(), view.user?.displayName].filter(n => n && n !== '我');

    function importedOf(view, chatId) {
        const out = [];
        for (const [threadId, t] of Object.entries(view.threads ?? {})) {
            for (const m of t.hotMessages ?? []) {
                if (m.origin === 'story_regex21' && m.storyImportRef && m.storyImportRef.chatId === chatId) out.push({ threadId, msgId: m.id, ref: m.storyImportRef, text: m.text ?? '' });
            }
        }
        return out;
    }

    function buildMessage(item, contact, now, n) {
        return {
            id: makeId('msg', now + n), from: item.mine ? 'me' : contact.id, kind: 'text', text: item.text,
            createdAt: now + n, displayTime: displayTimeOf(item.time), deliveryState: 'sent', visibility: 'private', markedForStory: false,
            origin: 'story_regex21', ...(item.time ? { storyTime: item.time } : {}),
            storyImportRef: { floor: item.floor, sendDate: item.sendDate, swipeId: item.swipeId, lineIndex: item.lineIndex, chatId: item.chatId },
        };
    }

    const importsAt = index => (host.getChat()?.[index]?.extra?.[FLOOR_KEY]?.entries ?? [])
        .flatMap(e => e.id?.startsWith('story:r21-') || e.id === 'story:regex21' ? e.messages ?? [] : []);
    const bindingKey = m => pendingIdOf({ ...m.storyImportRef, peer: m.storyIdentity });
    function bindingsAt(st, view) {
        if (!st.gated || st.readOnly || st.generating) return [];
        const choices = Object.values(view.contacts).filter(c => c.kind !== 'group'
            && st.threadIds.includes(c.id) && visibleIn(st.chatId)(c))
            .map(({ id, name, remark }) => ({ id, name, remark }));
        const batches = new Map();
        for (const m of importsAt(st.floorIndex)) {
            if (m.visibility === 'group' || !m.storyIdentity || !m.storyImportRef) continue;
            const id = bindingKey(m);
            if (!batches.has(id)) batches.set(id, {
                id, status: 'bound', senderName: m.storyIdentity, boundContactId: m.threadId, floor: st.floorIndex,
                identityChoices: choices.filter(c => c.id !== m.threadId), messages: [],
            });
            batches.get(id).messages.push({ speaker: m.speaker, rawText: m.text, displayTime: m.displayTime, mine: m.from === 'me' });
        }
        return [...batches.values()];
    }

    /** 用户亲手认的，记到这段剧情里，以后同一个显示名不再问。 */
    const remember = (chatId, name, item, expectedFloor) => store.mutateChat(s => {
        if (expectedFloor) requireWritableFloor(ctx, expectedFloor);
        const names = { ...s.appData?.storyNames };
        names[name] = { ...item, by: 'user' };
        s.appData = { ...s.appData, storyNames: names };
    }, chatId);

    /**
     * 同层：按名片和用户的认领，把名单、自动联系人整理好，返回新的视图。
     * 只动自动收进来的人；没消息又没被用户改过的（多半是重抽掉的路人）顺手拿掉。
     */
    async function settlePeople(view, chatId, cards, items, userNames, rows) {
        const names = namesFrom(view, chatId, cards, userNames);
        const phone = store.getPhoneState();
        const merged = mergedPeople(names, chatId);
        const wanted = new Map();
        const want = name => wanted.set(storyPersonId(chatId, name), name);
        for (const item of items) {
            if (item.group) continue;
            const known = names[item.peer];
            if (known?.as === 'nick') { if (known.of === storyPersonId(chatId, known.real) && !merged[known.of]) want(known.real); continue; }
            if (known || !candidates(view, chatId, item.peer).some(c => c.id !== storyPersonId(chatId, item.peer))) want(item.peer);
        }
        const facts = name => {
            const n = names[name];
            return n?.as === 'alt' ? { altOf: merged[n.of] ?? n.of, altReal: n.real ?? '', altKnown: !!n.known } : { altOf: '', altReal: '', altKnown: false };
        };
        const mine = Object.values(phone.contacts).filter(c => c.storyAuto && c.homeChat?.chatId === chatId);
        const idle = mine.filter(c => !wanted.has(c.id) && !c.profileUpdatedAt && !c.pinned && !c.remark && (!c.personaCard || c.loreAuto === true) && !phone.threads[c.id]?.hotMessages.length);
        const inUse = idle.length ? JSON.stringify([names, rows.map(row => row?.extra?.[FLOOR_KEY])]) : '';
        const drop = idle.filter(c => !inUse.includes(c.id)).map(c => c.id);
        const patch = mine.filter(c => !drop.includes(c.id) && Object.entries(facts(c.name)).some(([k, v]) => c[k] !== v)).map(c => c.id);
        const create = [...wanted].filter(([id]) => !phone.contacts[id]);
        if (drop.length || patch.length || create.length) {
            const homeChat = currentHome(host);
            const now = clock.now();
            await store.mutatePhone(s => {
                for (const id of drop) removeContact(s, id);
                for (const id of patch) Object.assign(s.contacts[id], facts(s.contacts[id].name));
                for (const [id, name] of create) {
                    s.contacts[id] = createContact({ id, name, initial: (/[A-Za-z]/.exec(name)?.[0] ?? '#').toUpperCase(), source: 'story_anchor', storyAuto: true, addedAt: now, storyRecognized: true, homeChat, ...facts(name) });
                    s.threads[id] ??= createThread(id);
                }
            });
        }
        if (JSON.stringify(names) !== JSON.stringify(view.appData?.storyNames ?? {})) {
            await store.mutateChat(s => { s.appData = { ...s.appData, storyNames: names }; }, chatId);
        } else if (!drop.length && !patch.length && !create.length) return view;
        bus.emit('contact:changed', { source: 'story_names' });
        return getComposedState(chatId);
    }
    // 已并进别人的自动联系人不在视图里，判断「还在不在」要看原始通讯录
    const namesFrom = (view, chatId, cards, userNames) => resolveStoryNames({ cards, previous: view.appData?.storyNames, contacts: view.contacts,
        exists: id => !!(view.contacts[id] ?? store.getPhoneState().contacts[id]), isVisible: visibleIn(chatId), chatId, userNames });
    /** 没有名片时，这个显示名可能是谁：正文里认识的人，或还没和本对话绑定的同名手机好友。 */
    const candidates = (view, chatId, name) => Object.values(view.contacts).filter(c => c.kind !== 'group'
        && (visibleIn(chatId)(c) || c.personaSource === 'phone') && [c.name, c.remark, ...(c.aliases ?? [])].includes(name));

    async function correctBinding(id, contactId, previousId, expectedFloor) {
        const st = requireWritableFloor(ctx, expectedFloor);
        const view = getComposedState(st.chatId);
        const batch = bindingsAt(st, view).find(p => p.id === id && p.boundContactId === previousId);
        if (!batch?.identityChoices.some(c => c.id === contactId)) {
            throw new LiveError('rejected', '人物身份已变化，请重新选择当前聊天的联系人');
        }
        // 先记名字再挪：挪完到记下之间若有一次重扫，会按旧名单挪回去。没挪成就把名字还原。
        const before = view.appData?.storyNames?.[batch.senderName];
        await remember(st.chatId, batch.senderName, { as: 'nick', of: contactId }, expectedFloor);
        // 只挪本候选里来自正文的这一批，保留消息 ID、引用、私聊和群聊的其他记录。
        const items = importsAt(st.floorIndex).map(m => {
            if (m.threadId !== previousId || m.visibility === 'group' || bindingKey(m) !== id) return m;
            return { ...m, threadId: contactId, from: m.from === 'me' ? 'me' : contactId };
        });
        const moved = await ctx.floor.importStory(items)
            || importsAt(st.floorIndex).some(m => m.threadId === contactId && m.visibility !== 'group' && bindingKey(m) === id);
        if (!moved) {
            await store.mutateChat(s => {
                const names = { ...s.appData?.storyNames };
                if (before) names[batch.senderName] = before; else delete names[batch.senderName];
                s.appData = { ...s.appData, storyNames: names };
            }, st.chatId);
            throw new LiveError('rejected', '更正没有保存，请重新打开本楼核对');
        }
        bus.emit('story-import:changed', { pending: view.pendingStoryImports.filter(p => p.status === 'pending').length, notices: [] });
        return { contactId, imported: batch.messages.length };
    }

    async function syncOnce() {
        if (!kernel.isEnabled() || !ctx.isStoryChat()) return EMPTY;
        const chatId = host.getChatId?.();
        if (chatId == null) return EMPTY;
        let view = getComposedState(chatId);
        const rows = host.getChat?.() ?? [];
        const cards = readNameCards(rows);
        const userNames = userNamesOf(view);
        const st = ctx.floor.status();
        if (st.unsupportedGroup) return EMPTY;
        const floorMode = st.gated;
        const scan = scanChat(rows, { userNames: [...userNames, ...ownHandles(cards, userNames)], withSystem: floorMode });
        for (const it of scan) it.chatId = chatId;
        const items = floorMode ? scan.filter(it => it.floor === st.latestIndex) : scan;
        if (floorMode) {
            // 生成途中或本楼写不进去：先不认人，免得把路人误报成待确认
            if (st.generating || (st.readOnly && !st.historical)) return { ...EMPTY, pending: (view.pendingStoryImports ?? []).filter(p => p.status === 'pending').length };
            view = await settlePeople(view, chatId, cards, items, userNames, rows);
            if (!kernel.isEnabled() || host.getChatId?.() !== chatId) return EMPTY;
        }
        const names = view.appData?.storyNames ?? {};
        const onRow = importsAt(st.latestIndex);
        const merged = mergedPeople(names, chatId);
        const personOf = name => {
            const known = names[name];
            const id = known?.as === 'nick' ? known.of : storyPersonId(chatId, name);
            return merged[id] ?? id;
        };
        const identity = item => {
            if (item.group) {
                const groups = (ctx.floor.api.view({ floorIndex: st.latestIndex })?.threads ?? []).filter(g => g.id?.startsWith('floor-group:') && g.name === item.group);
                if (groups.length !== 1) return null;
                const group = groups[0];
                const members = group.participantIds.filter(id => names[item.sender] ? id === personOf(item.sender) : view.contacts[id]?.name === item.sender);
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
            existing: { imported: floorMode ? [] : importedOf(view, chatId), pending: prevPending },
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
            await ctx.floor.importStory(mine);
        }
        const pendingChanged = JSON.stringify(plan.pending) !== JSON.stringify(prevPending);
        const phoneChanged = plan.add.length || plan.update.length || plan.remove.length;
        if (!pendingChanged && !phoneChanged) return { ...EMPTY, pending: prevPending.filter(p => p.status === 'pending').length };
        if (!kernel.isEnabled() || host.getChatId?.() !== chatId) return EMPTY; // 扫的过程中被关 / 切走：放弃

        if (phoneChanged) {
            const now = clock.now();
            await store.mutatePhone(p => {
                for (const r of plan.remove) {
                    const t = p.threads?.[r.threadId];
                    if (t) t.hotMessages = t.hotMessages.filter(m => m.id !== r.msgId);
                }
                for (const u of plan.update) {
                    const m = p.threads?.[u.threadId]?.hotMessages.find(x => x.id === u.msgId);
                    if (!m) continue;
                    m.text = u.text;
                    if (u.ref) m.storyImportRef = { ...u.ref, chatId };
                }
                plan.add.forEach(({ item, contact }, n) => {
                    (p.threads[contact.id] ??= createThread(contact.id)).hotMessages.push(buildMessage(item, contact, now, n));
                });
            });
            for (const tid of new Set([...plan.add.map(a => a.contact.id), ...plan.update.map(u => u.threadId), ...plan.remove.map(r => r.threadId)])) bus.emit('message:updated', { threadId: tid, source: 'story_regex21' });
        }
        if (pendingChanged) {
            const known = new Set(prevPending.map(p => p.id));
            await store.mutateChat(s => { s.pendingStoryImports = structuredClone(plan.pending); }, chatId);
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

    const requireOn = () => {
        kernel.guard();
        const chatId = host.getChatId?.();
        if (chatId == null || !ctx.isStoryChat() || !ctx.inStoryPhone()) throw new LiveError('rejected', '请先打开剧情手机');
        return chatId;
    };

    const api = {
        /** 待确认的正文手机消息（含已忽略的；界面按 status 过滤）。每项附 notice 一句话。 */
        getPendingStoryImports({ includeBound = false } = {}) {
            const chatId = host.getChatId?.();
            if (chatId == null || !ctx.isStoryChat() || !ctx.inStoryPhone()) return [];
            const view = getComposedState(chatId);
            const pending = (view.pendingStoryImports ?? []).map(p => ({ ...structuredClone(p), notice: describeStoryImport(p) }));
            return includeBound ? [...pending, ...bindingsAt(ctx.floor.status(), view)] : pending;
        },
        /** 用户点头：新建联系人（来源「正文出场」）并把这位的全部正文手机消息导入。群聊先不开放。 */
        async confirmStoryImport(id, { contactId, replaceContactId, expectedFloor } = {}) {
            const chatId = requireOn();
            if (expectedFloor || replaceContactId) requireWritableFloor(ctx, expectedFloor);
            await sync();
            if (replaceContactId) return correctBinding(id, contactId, replaceContactId, expectedFloor);
            if (expectedFloor) requireWritableFloor(ctx, expectedFloor);
            const p = (getComposedState(chatId).pendingStoryImports ?? []).find(x => x.id === id);
            if (!p) throw new LiveError('rejected', '这条待导入已经不在了（正文被改过，或已处理）');
            if (p.groupName) throw new LiveError('rejected', p.floorMode ? '请先在通讯录建立成员和群聊' : '群聊功能 P4 开放，先收在待确认里');
            const name = p.senderName;
            const contacts = getComposedState(chatId).contacts;
            const floorMode = ctx.floor.status().gated;
            if (host.getChatId?.() !== chatId || !kernel.isEnabled()) throw new LiveError('rejected', '当前正文已切换');
            if (floorMode && contactId && !p.identityChoices?.some(c => c.id === contactId)) {
                throw new LiveError('rejected', '请选择有效的联系人');
            }
            const existing = floorMode ? contacts[contactId] : Object.values(contacts).find(c => c.name === name && visibleIn(chatId)(c))
                ?? (p.phoneMatchId ? contacts[p.phoneMatchId] : null) ?? phoneTwinOf(contacts, name, chatId);
            const cid = existing?.id ?? (floorMode ? 'story-person:' + newId() : contactIdFor(name, chatId));
            const now = clock.now();
            const homeChat = currentHome(host);
            await store.mutatePhone(s => {
                if (expectedFloor) requireWritableFloor(ctx, expectedFloor);
                const old = s.contacts[cid];
                if (old?.personaSource === 'phone') {
                    // 并入手机里已有的纯手机好友：只记「本对话里认过 TA」，人设与归属不动
                    old.storyChats = [...new Set([...(old.storyChats ?? []), String(chatId)])];
                } else if (!old) {
                    s.contacts[cid] = createContact({ id: cid, name, initial: (/[A-Za-z]/.exec(name)?.[0] ?? '#').toUpperCase(), source: 'story_anchor', addedAt: now, storyRecognized: true, homeChat });
                }
                s.threads[cid] ??= createThread(cid);
            });
            if (floorMode) await remember(chatId, name, { as: 'nick', of: cid }, expectedFloor);
            bus.emit('contact:changed', { contactId: cid });
            await sync();
            if (floorMode) {
                if (expectedFloor) requireWritableFloor(ctx, expectedFloor);
                const imported = importsAt(p.floor).filter(m => m.threadId === cid && bindingKey(m) === id).length;
                if (!imported) throw new LiveError('rejected', '本楼消息未能保存，请核对后重试');
                return { contactId: cid, imported };
            }
            return { contactId: cid, imported: getComposedState(chatId).threads[cid]?.hotMessages.filter(m => m.origin === 'story_regex21').length ?? 0 };
        },
        /**
         * 正文里的显示名到底是谁。as: 'nick' 就是某人（聊天并过去）；'alt' 是某人的小号（分开聊）；'self' 就是 TA 自己（拆开 / 撤回）。
         */
        async setStoryIdentity(name, { as = 'self', of = '' } = {}) {
            const chatId = requireOn();
            const st = ctx.floor.status();
            if (!st.gated || st.readOnly || st.generating) throw new LiveError('rejected', '请回到最新楼，等正文写完再认');
            const id = storyPersonId(chatId, name);
            const contacts = getComposedState(chatId).contacts;
            if (as !== 'self' && (!['nick', 'alt'].includes(as) || of === id || !contacts[of] || contacts[of].kind === 'group' || !visibleIn(chatId)(contacts[of]))) {
                throw new LiveError('rejected', '请先选好 TA 是谁');
            }
            await remember(chatId, name, as === 'self' ? { as } : { as, of, real: contacts[of].name, ...(as === 'alt' && { known: true }) });
            await sync();
            const contactId = as === 'nick' ? of : id;
            bus.emit('contact:changed', { contactId });
            return { contactId };
        },
        /** 个人主页用：TA 能不能认、是谁的小号（用户还不知道的不说）、有哪些显示名并在 TA 这里。 */
        getStoryIdentity(id) {
            const chatId = host.getChatId?.();
            if (chatId == null || !ctx.floor.status().gated) return null;
            const view = getComposedState(chatId);
            const c = view.contacts[id];
            if (!c || c.kind === 'group') return null;
            const names = view.appData?.storyNames ?? {};
            const merged = mergedPeople(names, chatId);
            return {
                name: c.name,
                claimable: !!c.storyAuto && c.homeChat?.chatId === chatId,
                altOf: c.altKnown ? view.contacts[c.altOf]?.name || c.altReal || '' : '',
                merged: Object.keys(names).filter(name => name !== c.name && merged[storyPersonId(chatId, name)] === id),
                choices: Object.values(view.contacts).filter(o => o.id !== id && o.kind !== 'group' && visibleIn(chatId)(o)).map(({ id, name, remark }) => ({ id, name, remark })),
            };
        },
        /** 随「Live近况」发给正文模型的名片写法；没在用同层手机时为空。重抽时不看将被换掉的那一层。 */
        storyNamePrompt({ type = 'normal' } = {}) {
            const chatId = host.getChatId?.();
            if (!kernel.isEnabled() || chatId == null || !ctx.floor.status().gated) return '';
            const view = getComposedState(chatId);
            const rows = [...host.getChat?.() ?? []];
            if (['swipe', 'regenerate'].includes(type) && rows.length && !rows.at(-1).is_user) rows.pop();
            const cards = readNameCards(rows);
            const userName = host.getUserName?.() || '用户';
            const names = namesFrom(view, chatId, cards, userNamesOf(view));
            const known = describeStoryNames({ cards, names, contacts: view.contacts, userName });
            return renderTemplate(resolvePrompt('story_name_card', ctx.getSettings()).text, { userName, known: known.join('\n') || '（还没有）' }).trim();
        },
        /** 不导入：标已忽略（留着记录，同一楼同一版本不会再提示）。 */
        async ignoreStoryImport(id, { expectedFloor } = {}) {
            const chatId = requireOn();
            const found = await store.mutateChat(s => {
                if (expectedFloor) requireWritableFloor(ctx, expectedFloor);
                const p = (s.pendingStoryImports ?? []).find(x => x.id === id);
                if (!p) return false;
                p.status = 'ignored';
                return true;
            }, chatId);
            if (!found) throw new LiveError('rejected', '这条待导入已经不在了');
            bus.emit('story-import:changed', { pending: getComposedState(chatId).pendingStoryImports.filter(p => p.status === 'pending').length, notices: [] });
            return true;
        },
        syncStoryImports: () => sync(),
    };

    const module = {
        id: 'story-import',
        activate() {
            if (offs.length) return;
            const run = () => { sync().catch(e => logger?.warn?.('[蓝图Live] 正文手机消息导入失败', e)); };
            const t = host.eventTypes ?? {};
            for (const ev of [t.MESSAGE_RECEIVED, t.MESSAGE_SWIPED, t.MESSAGE_DELETED, t.MESSAGE_EDITED, t.CHAT_CHANGED, t.GENERATION_ENDED].filter(Boolean)) offs.push(host.on(ev, run));
            // 用户在手机里新建 / 确认了联系人：对当前正文已有楼层补扫一次，并把同名待确认并入
            offs.push(bus.on('contact:changed', run));
            run(); // 关着期间正文可能写过
        },
        deactivate() { for (const off of offs) off?.(); offs = []; },
        dispose() { for (const off of offs) off?.(); offs = []; },
    };

    return { api, module, sync };
}
