// 群聊里每位成员和用户私下聊过什么：有聊天小结用最近一则，没有就取最近几句。每人不超过 80 字，不为它多发请求。
import { selectVisibleContext } from '../core/visibility.js';
import { messageLine, recentPhoneMessages } from './message-format.js';
import { stripThinking } from './output-protocol.js';

const MAX = 80;
const clip = text => { const all = Array.from(text); return all.length > MAX ? all.slice(0, MAX - 1).join('') + '…' : text; };
const flat = text => stripThinking(String(text ?? '')).replace(/\s+/g, ' ').trim();

/** 返回 [{ name, content }]。没聊过的不写；拒收的、撤回的、没发出去的不算聊过。 */
export function memberPrivates({ chatState, memberIds = [], userLabel }) {
    return memberIds.flatMap(id => {
        const name = chatState.contacts?.[id]?.name;
        const thread = name && selectVisibleContext(chatState, { kind: 'dm', contactId: id }).threads[id];
        if (!thread || thread.kind === 'group') return [];
        const summary = flat(thread.softSummaries?.at(-1)?.diaryText);
        if (summary) return [{ name, content: clip(summary) }];
        const lines = recentPhoneMessages(thread, 6, { excludeDiary: true })
            .filter(m => !['sep', 'system_note', 'inner_voice'].includes(m.kind) && m.visibility !== 'internal')
            .map(m => flat(messageLine(m, name, userLabel))).filter(Boolean);
        const kept = [];
        for (const line of lines.reverse()) {
            if (kept.length && Array.from([line, ...kept].join('；')).length > MAX) break;
            kept.unshift(line);
        }
        return kept.length ? [{ name, content: clip(kept.join('；')) }] : [];
    });
}
