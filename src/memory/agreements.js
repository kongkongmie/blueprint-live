// 约定账本：候选 -> 用户确认 -> 有效；改期保留变更顺序；状态变化自动成一条手机纪事。
// 全部经 store.mutatePhone（串行写队列，全局层）。私聊约定永远 visibility:'private'。
import { sameStoryChat } from '../core/state-view.js';
import { makeId } from '../storage/basics.js';

const norm = s => String(s ?? '').replace(/\s+/g, '');

export function createChronicle({ now, text, contactId, source = 'agreement_change', msgId = '', storyTime = '', storyRef = null, homeChatId = null, homeChat = null }) {
    return {
        id: makeId('chr', now), createdAt: now, source, visibility: 'private', knowerIds: [contactId], text,
        sourceThreadId: contactId, sourceMsgRange: { fromMsgId: msgId, toMsgId: msgId },
        parallelAllowedInStory: false, storyRef, status: 'active', summarizedInMega: { done: false },
        ...(storyTime ? { storyTime } : {}),
        ...(homeChat ? { homeChat } : {}),
        ...(homeChatId ? { homeChatId } : {}),
    };
}

export function createAgreementLedger({ store, clock, getChatId, onChange = () => {} }) {
    const find = (state, id) => state.agreements.find(a => a.id === id);
    const homeOf = (state, cid) => (state.contacts?.[cid]?.personaSource === 'phone' ? null : (state.contacts?.[cid]?.homeChat?.chatId ?? getChatId?.() ?? null));

    return {
        /** 把解析出的候选写成 state:'candidate'。同联系人已有同文本的候选 / 有效约定则跳过。返回新建记录。 */
        async addCandidates(contactId, candidates, { sourceMsgId = '', storyTime = '', scope = store } = {}) {
            const now = clock.now();
            const created = await scope.mutatePhone(state => {
                const out = [];
                const homeChat = state.contacts?.[contactId]?.homeChat ?? null;
                const sameHome = a => homeChat ? sameStoryChat(a.homeChat, homeChat) : !a.homeChat;
                for (const c of candidates) {
                    const text = String(c.text ?? '').trim();
                    if (!text) continue;
                    const dup = state.agreements.some(a => a.withContactId === contactId && sameHome(a) && ['candidate', 'active'].includes(a.state) && norm(a.text) === norm(text));
                    if (dup) continue;
                    const target = c.reschedule ? [...state.agreements].reverse().find(a => a.withContactId === contactId && sameHome(a) && a.state === 'active') : null;
                    const rec = {
                        id: makeId('agr', now), withContactId: contactId, visibility: 'private', state: 'candidate', text,
                        whenText: c.whenText || '', whereText: c.whereText || '', history: [], sourceMsgId, createdAt: now, updatedAt: now,
                        ...(homeChat ? { homeChat } : {}),
                        ...(target ? { replacesId: target.id } : {}), ...(storyTime ? { storyTime } : {}),
                    };
                    state.agreements.push(rec);
                    out.push(rec);
                }
                return out;
            });
            for (const rec of created) onChange({ contactId, agreementId: rec.id, state: 'candidate' });
            return created;
        },

        /** 用户点确认。改期候选：就地更新原有效约定、旧文本进 history，候选并入不单独留。 */
        async confirm(id) {
            const now = clock.now();
            const result = await store.mutatePhone(state => {
                const cand = find(state, id);
                if (!cand || cand.state !== 'candidate') throw new Error('不是待确认的候选');
                const old = cand.replacesId ? find(state, cand.replacesId) : null;
                let rec;
                let chronicleText;
                if (old && old.state === 'active') {
                    old.history.push({ text: old.text, changedAt: now, reason: 'rescheduled' });
                    chronicleText = `约定改期：「${old.text}」改为「${cand.text}」，只有你和 TA 知道。`;
                    Object.assign(old, { text: cand.text, whenText: cand.whenText, whereText: cand.whereText, sourceMsgId: cand.sourceMsgId, updatedAt: now });
                    state.agreements.splice(state.agreements.indexOf(cand), 1);
                    rec = old;
                } else {
                    cand.state = 'active';
                    cand.updatedAt = now;
                    delete cand.replacesId;
                    chronicleText = `新约定：${cand.text}，只有你和 TA 知道。`;
                    rec = cand;
                }
                const chr = createChronicle({ now, text: chronicleText, contactId: rec.withContactId, msgId: rec.sourceMsgId, storyTime: rec.storyTime, homeChat: rec.homeChat, homeChatId: rec.homeChat?.chatId ?? homeOf(state, rec.withContactId) });
                state.chronicles.push(chr);
                rec.linkedChronicleId = chr.id;
                return structuredClone(rec);
            });
            onChange({ contactId: result.withContactId, agreementId: result.id, state: 'active' });
            return result;
        },

        async ignore(id) { return this.setState(id, 'ignored'); },

        /** 通用状态变更：active -> fulfilled / cancelled 会写一条纪事。 */
        async setState(id, next) {
            const now = clock.now();
            const result = await store.mutatePhone(state => {
                const rec = find(state, id);
                if (!rec) throw new Error('找不到约定');
                const prev = rec.state;
                rec.state = next;
                rec.updatedAt = now;
                if (prev === 'active' && (next === 'fulfilled' || next === 'cancelled')) {
                    rec.history.push({ text: rec.text, changedAt: now, reason: next });
                    state.chronicles.push(createChronicle({ now, text: `约定${next === 'fulfilled' ? '已兑现' : '已取消'}：${rec.text}。`, contactId: rec.withContactId, msgId: rec.sourceMsgId, homeChat: rec.homeChat, homeChatId: rec.homeChat?.chatId ?? homeOf(state, rec.withContactId) }));
                }
                return structuredClone(rec);
            });
            onChange({ contactId: result.withContactId, agreementId: result.id, state: next });
            return result;
        },
    };
}
