
const SEPARATOR_GAP_MS = 20 * 60_000;

/** 把消息整理成「分隔线 + 气泡」序列；同一个人连续的气泡标 continued（已发、已归档与待发送草稿不粘连）。 */
export function groupMessages(messages) {
    const items = [];
    let prev = null;
    let lastStory = null;
    for (const m of messages) {
        if (m.kind === 'retracted' && !m.retracted) continue;
        if (prev?.archived && !m.archived) {
            items.push({ type: 'archive_sep', label: '以上为已归档历史（只读）' });
        }
        const gap = prev ? m.createdAt - prev.createdAt : Infinity;
        const storyChanged = m.storyTime && m.storyTime !== lastStory;
        if (!prev || gap > SEPARATOR_GAP_MS || storyChanged) {
            items.push({ type: 'sep', label: m.storyTime || m.displayTime || '' });
        }
        const sameLane = !!prev && (prev.deliveryState === 'draft') === (m.deliveryState === 'draft') && !!prev.archived === !!m.archived;
        items.push({ type: 'msg', msg: m, mine: m.from === 'me', continued: sameLane && !['system_note', 'retracted', 'poke'].includes(prev.kind) && prev.from === m.from && !(items.at(-1)?.type === 'sep') });
        prev = m;
        lastStory = m.storyTime ?? lastStory;
    }
    return items;
}

/** 同层等回复时，发出的那几条还留在草稿里：算已发出，不算待发送。 */
export function splitDrafts(data, contactId) {
    const all = data.getDrafts?.(contactId) ?? [];
    return { sending: all.filter(d => d.sending), waiting: all.filter(d => !d.sending) };
}

export function collectMessages({ data, contactId, loadedShards, optimistic }) {
    const archivedMsgs = [];
    const archivedSeen = new Set();
    for (const seq of [...loadedShards.keys()].sort((a, b) => a - b)) {
        for (const m of loadedShards.get(seq) ?? []) {
            if (m && !archivedSeen.has(m.id)) {
                archivedSeen.add(m.id);
                archivedMsgs.push({ ...m, archived: true });
            }
        }
    }
    const stored = data.getMessages(contactId).filter(m => !archivedSeen.has(m.id));
    const have = new Set(stored.map(m => m.id));
    const extra = [...optimistic.values()].filter(m => !have.has(m.id) && !archivedSeen.has(m.id));
    const { sending, waiting } = splitDrafts(data, contactId);
    for (const { sending: _, ...m } of sending) if (!optimistic.has(m.id) && !have.has(m.id)) extra.push({ ...m, from: 'me', deliveryState: 'sent' });
    const drafts = waiting.map(d => ({
        ...d,
        from: 'me',
        deliveryState: 'draft',
        displayTime: '待发送',
    }));
    const all = [...archivedMsgs, ...stored, ...extra, ...drafts];
    if (typeof data.resolveSticker !== 'function') return all;
    return all.map(m => {
        if (m?.kind !== 'sticker') return m;
        const resolved = data.resolveSticker(m, contactId);
        return {
            ...m,
            resolvedSticker: resolved ?? { stickerId: m.stickerId ?? '', packId: '', name: m.sticker ?? '', category: '', src: '', missing: true },
        };
    });
}
