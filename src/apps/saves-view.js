import { shownName } from '../core/names.js';
import { describeMessagePlain } from '../memory/message-format.js';

const stamp = ts => ts == null ? '' : new Date(ts).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
export function buildSavesView(data, id) {
    const { rows, offer } = data.getContactSaves?.(id) ?? { rows: [] };
    const c = data.getContact(id);
    const items = rows.map(r => ({ ...r,
        detail: [stamp(r.lastAt), r.count ? `${r.count} 条消息` : '暂无消息'].filter(Boolean).join(' · '),
        lines: r.preview.map(m => `${m.from === 'me' ? '我' : shownName(c)}：${describeMessagePlain(m)}`),
    })).sort((a, b) => Number(b.active) - Number(a.active) || b.lastAt - a.lastAt);
    return { items, offer, current: items[0]?.chatId, sources: items.filter(r => !r.active && r.hasHistory) };
}
