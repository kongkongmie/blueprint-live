import { sameStoryChat, storyChatKey } from '../story-chat-key.js';
import { describeStoryNames, mergedPeople, readNameCards, storyPersonId } from '../../memory/story-names.js';
import { renderTemplate, resolvePrompt } from '../../memory/prompts.js';
import { createContact, createThread } from '../../storage/schema.js';
import { currentHome, findAway, isAway, joinSave } from '../../storage/contact-saves.js';
import { requireWritableFloor } from '../api-contacts.js';
import { LiveError } from '../errors.js';
import { newId } from '../uuid.js';
import { describeStoryImport } from './import-sync.js';

export function createImportConfirmation(context, people, bindings, sync) {
    const { ctx, host, store, kernel, clock, bus, getComposedState, contactIdFor } = context;
    const { visibleIn, phoneTwinOf, remember, namesFrom, userNamesOf } = people;
    const { importsAt, bindingKey, bindingsAt, correctBinding } = bindings;

    const requireOn = () => {
        kernel.guard();
        const chatId = host.getChatId?.();
        if (chatId == null || !ctx.isStoryChat() || !ctx.inStoryPhone()) throw new LiveError('rejected', '请先打开剧情手机');
        return chatId;
    };

    return {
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
            const homeChat = currentHome(host);
            await sync();
            if (!sameStoryChat(homeChat, currentHome(host))) throw new LiveError("rejected", "当前正文已切换");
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
            const away = existing ? null : findAway(store.getPhoneState(), homeChat, name, [], { auto: false });
            const cid = existing?.id ?? away?.id ?? (floorMode ? 'story-person:' + newId() : contactIdFor(name, chatId));
            const now = clock.now();
            await store.mutatePhone(s => {
                if (!sameStoryChat(homeChat, currentHome(host))) throw new LiveError("rejected", "当前正文已切换");
                if (expectedFloor) requireWritableFloor(ctx, expectedFloor);
                const old = s.contacts[cid];
                if (old?.personaSource === 'phone') {
                    // 并入手机里已有的纯手机好友：只记「本对话里认过 TA」，人设与归属不动
                    old.storyChats = [...new Set([...(old.storyChats ?? []), storyChatKey(homeChat)])];
                } else if (old && isAway(old, homeChat)) joinSave(s, cid, homeChat);
                else if (!old) {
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
            const id = storyPersonId(storyChatKey(host.getHomeChatRef?.()), name);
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
            const merged = mergedPeople(names, storyChatKey(host.getHomeChatRef?.()));
            return {
                name: c.name,
                claimable: !!c.storyAuto && sameStoryChat(c.homeChat, host.getHomeChatRef?.()),
                altOf: c.altKnown ? view.contacts[c.altOf]?.name || c.altReal || '' : '',
                merged: Object.keys(names).filter(name => name !== c.name && merged[storyPersonId(storyChatKey(host.getHomeChatRef?.()), name)] === id),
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
}
