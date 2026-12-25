// 群里最近聊的：TA 也在群里、都看见了，私聊、见面和打电话时带上一小段。私聊的内容不会反过来进群。
import { messageLine } from './message-format.js';
import { promptLabel } from './prompts.js';

const WINDOW = 3 * 24 * 3600_000;
const MAX_GROUPS = 2;
const MAX_LINES = 12;

/** visible：selectVisibleContext 的结果（已只剩 TA 所在的群）。 */
export function groupRecent({ visible, contactId, settings, now, userLabel }) {
    const groups = Object.values(visible.threads).filter(t => t.kind === 'group' && t.id !== contactId).map(thread => ({
        thread, lines: (thread.hotMessages ?? []).filter(m => m.kind !== 'retracted' && !['pending', 'failed'].includes(m.deliveryState) && now - m.createdAt < WINDOW).slice(-MAX_LINES),
    })).filter(g => g.lines.length).sort((a, b) => b.lines.at(-1).createdAt - a.lines.at(-1).createdAt).slice(0, MAX_GROUPS);
    const text = groups.map(({ thread, lines }) => [promptLabel(settings, 'groupRecent', { groupName: thread.name || '群聊' }),
        ...lines.map(m => messageLine(m, m.speaker || '群成员', userLabel))].filter(Boolean).join('\n')).join('\n');
    return { text, count: groups.reduce((n, g) => n + g.lines.length, 0) };
}
