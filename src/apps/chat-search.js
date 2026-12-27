import { describeMessagePlain } from '../memory/message-format.js';

export async function chatHistory(data, id, active = () => true) {
    const rows = [], shards = new Map();
    let missing = false;
    for (const { seq } of data.getArchiveShards?.(id) ?? []) {
        if (!active()) return { rows: [], missing };
        try {
            const { messages } = await data.loadArchiveShard(id, seq);
            shards.set(seq,messages);
            rows.push(...messages);
        }
        catch { missing = true; }
    }
    if (active()) rows.push(...data.getMessages(id));
    return { shards, rows: rows.filter(m => !m.displayHidden && m.kind !== 'retracted').reverse(), missing };
}

export function searchChat(rows, query = '', kind = '', date = '') {
    const needle = query.trim().toLowerCase();
    return rows.flatMap(msg => {
        if (kind === 'money' ? !['transfer', 'redpacket'].includes(msg.kind) : kind && kind !== msg.kind) return [];
        const d = new Date(msg.createdAt);
        const day = [d.getFullYear(), d.getMonth()+1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
        if (date && day !== date) return [];
        const text = String(describeMessagePlain(msg) || msg.text || '');
        const index = text.toLowerCase().indexOf(needle);
        return index < 0 ? [] : [{ msg, text, index, day }];
    });
}
