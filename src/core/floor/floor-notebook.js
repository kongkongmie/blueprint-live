import { applyNotebookEdit } from '../api-notebook.js';
import { floorMemory } from '../../memory/floor-record.js';
import { reject, uuid } from './floor-context.js';

export function createFloorNotebook(floor, { scope, status }) {
    const { kernel, bus, clock, getSettings, session, state, changed } = floor;

    async function editMemory(id, saveId, action, input) {
        kernel.guard();
        const loc = scope({ threadId: id });
        if (!loc || loc.group || loc.contact?.homeChat?.chatId !== saveId
            || !loc.snapshot || status().readOnly || state.gen || state.pending) throw reject(status().note || '当前楼层的小本本只读');
        const before = floorMemory(session.read({ through: loc.snapshot.floorIndex }), [id, ...(id === loc.mainThreadId ? [loc.dmId] : [])]);
        const after = structuredClone(before);
        const at = clock.now();
        applyNotebookEdit(after, action, input, at, getSettings().notebook);
        const memory = { at };
        for (const key of ['relationNow', 'knowsUser', 'autoNotes']) {
            if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) memory[key] = after[key];
        }
        memory.noteChanges = after.notebook.filter(note => JSON.stringify(note) !==
            JSON.stringify(before.notebook.find(n => n.id === note.id)));
        if (Object.keys(memory).length === 2 && !memory.noteChanges.length) return;
        const result = await session.commit(loc.snapshot, { type: 'event', entry: {
            id: uuid(), events: [{ id: uuid(), threadId: id, memory }],
        } });
        if (!result.ok) throw reject(`小本本保存失败（${result.reason}）`);
        changed();
        bus.emit('notebook:changed', { contactId: id });
    }

    return { editMemory };
}
