import { recallNotes, saveEmbeddings, removeNoteVectors } from '../memory/notebook-vector.js';
import { decideNote, invalidateNote, RECALL_LIMIT, memoryWork, categories, highlights, knownText, notesOn, personaOf, putNote, setRelation, wholeBook } from '../memory/notebook.js';
import { createThread } from '../storage/schema.js';

export function applyNotebookEdit(t, action, input, now, options) {
    let removed;
    switch (action) {
        case 'auto': t.autoNotes = !!input.enabled; break;
        case 'write': putNote(t, input, 'story', now); break;
        case 'restore': {
            const n = t.notebook?.find(n => n.id === input.id && n.deleted);
            if (!n) throw Error('未找到作废记录');
            if (decideNote(t.notebook, n).item) throw Error('已有同主题记录，请编辑当前版本');
            delete n.deleted;
            delete n.deletedAt;
            delete n.deletedBy;
            break;
        }
        case 'pin': case 'delete': {
            const n = t.notebook?.find(n => n.id === input.id && !n.deleted);
            if (!n) throw Error('记录不存在');
            if (action === 'pin') {
                if (!wholeBook(options) && !n.pinned && t.notebook.filter(row => row.pinned && !row.deleted).length >= RECALL_LIMIT) throw Error(`每轮最多带 ${RECALL_LIMIT} 条，请先取消一条置顶`);
                n.pinned = !n.pinned;
            } else {
                removed = n;
                invalidateNote(n, now, 'story');
                t.recalled = t.recalled?.filter(key => key !== input.id);
            }
            break;
        }
        case 'relation':
            setRelation(t, input.text, now, '手动修改', true);
            (t.relationNow ??= {}).locked = !!input.locked;
            break;
        case 'known': {
            const frozen = input.locked ? (t.knowsUser?.locked ? t.knowsUser.frozen : highlights(t)) : '';
            t.knowsUser = { text: String(input.text ?? '').trim(), locked: !!input.locked, frozen };
            break;
        }
        default: throw Error('未知记事操作');
    }
    return removed;
}

export function createNotebookApi(ctx) {
    const { kernel, host, store, clock, bus, getSettings, fetchImpl } = ctx;
    const tavern = () => String(host.getUserPersona?.() ?? '').trim();
    return {
        getPersona(id) {
            const { user, contacts } = store.getPhoneState();
            const current = tavern();
            const fallback = ctx.me().tavernPersona;
            return { fallback, tavern: current, global: user.persona ?? '', enabled: user.personaEnabled !== false,
                override: contacts[id]?.userPersona ?? '', effective: personaOf(user, contacts[id], fallback) };
        },
        async setPersona({ enabled, global, overrides = {} }) {
            kernel.guard();
            await store.mutatePhone(p => {
                kernel.guard();
                if (enabled != null) p.user.personaEnabled = !!enabled;
                if (global != null) p.user.persona = String(global).trim();
                for (const [id, text] of Object.entries(overrides)) {
                    if (!Object.hasOwn(p.contacts, id)) throw Error('联系人已变更，请重试');
                    p.contacts[id].userPersona = String(text).trim();
                }
            });
        },
        getNotebook(id) {
            const p = store.getPhoneState();
            const t = ctx.floorGate?.(id) ? ctx.getComposedState().threads[id] : p.threads[id];
            const notes = (t?.notebook ?? []).filter(n => !n.deleted);
            const deleted = (t?.notebook ?? []).filter(n => n.deleted);
            return structuredClone({ saveId: p.contacts[id]?.homeChat?.chatId, categories: [...new Set([...categories, ...notes.map(n => n.category)])],
                notes, deleted, trace: t?.recallTrace, recalled: t?.recalled ?? [], auto: notesOn(t), relation: t?.relationNow ?? {}, known: t?.knowsUser ?? {},
                summary: knownText(t), highlights: t?.knowsUser?.locked ? t.knowsUser.frozen : highlights(t) });
        },
        async rebuildNotebook(id, saveId) {
            kernel.guard();
            if (ctx.floorGate?.(id)) throw Error('同层小本本使用当前路径的本地检索');
            const phone = store.getPhoneState(), options = getSettings().notebook;
            const notes = phone.threads[id]?.notebook;
            if (!phone.contacts[id] || phone.contacts[id].homeChat?.chatId !== saveId) throw Error('存档已切换');
            if (!notes?.some(n => !n.deleted)) throw Error('本档还没有可索引的条目');
            if (options.mode === 'local') throw Error('关键词检索不需要索引');
            const trace = {}, updates = [];
            await memoryWork(bus, 'rebuild', () => recallNotes({ kernel, host, contactId: id, saveId,
                fetchImpl, notes, options, trace, updates, rebuild: true }));
            kernel.guard();
            await store.mutatePhone((p, settings) => {
                kernel.guard();
                if (!p.contacts[id] || p.contacts[id].homeChat?.chatId !== saveId) throw Error('存档已切换');
                if (JSON.stringify(options) !== JSON.stringify(settings.notebook)) throw Error('检索设置已变化，请重新建立索引');
                saveEmbeddings(p.threads[id], updates, options);
            });
            return trace.layer;
        },
        async editNotebook(id, saveId, action, input = {}) {
            kernel.guard();
            if (ctx.floorGate?.(id)) return ctx.floor.editMemory(id, saveId, action, input);
            let removed;
            await store.mutatePhone((p, settings) => {
                kernel.guard();
                if (!p.contacts[id] || p.contacts[id].homeChat?.chatId !== saveId) throw Error('存档已切换，请重新打开');
                const t = p.threads[id] ??= createThread(id);
                if (t.kind === 'group') throw Error('小本本只用于私聊');
                const now = clock.now();
                removed = applyNotebookEdit(t, action, input, now, settings.notebook);
            });
            if (removed && host.vector && kernel.isEnabled() && getSettings().notebook.mode === 'auto') {
                await memoryWork(bus, 'remove', () => removeNoteVectors({ kernel, host, contactId: id, saveId }, removed));
            }
            bus.emit('notebook:changed', { contactId: id });
        },
    };
}
