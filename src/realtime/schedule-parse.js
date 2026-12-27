import { tokenize } from '../memory/output-protocol.js';
// 日程 / 改写回复解析（纯函数，无副作用）。格式见 prompts/templates.js 的 schedule_* 模板。
import { stripThinking } from '../memory/line-protocol.js';
import { parseClockOnDate } from './clocks.js';

export const VALID_PRESENCE = new Set(['online', 'busy', 'asleep']);

export function parseScheduleReply(raw, { dateStr, offsetMinutes, now, compressed = false } = {}) {
    const clean = tokenize(stripThinking(raw), 'schedule');
    const slots = [];
    const messages = [];
    let longAbsenceSummary = '';
    let greeting = '';

    for (const { keyword, body } of clean) {
        if (!body) continue;
        if (keyword === '换头像' && messages.length) messages.at(-1).choice = body;
        if (keyword === '近况') { longAbsenceSummary = body; continue; }
        if (keyword === '问候') { greeting = body; continue; }
        if (keyword === '日程') {
            const [tRaw, summary = '', presRaw = 'online'] = body.split(/[｜|]/).map(s => s.trim());
            const tm = /(\d{1,2})[:：](\d{2})/.exec(tRaw ?? '');
            if (tm && summary) {
                const time = `${String(Number(tm[1])).padStart(2, '0')}:${tm[2]}`;
                const p = presRaw.toLowerCase();
                slots.push({ time, summary, presenceHint: VALID_PRESENCE.has(p) ? p : 'online' });
            }
            continue;
        }

        if (keyword === '消息' || keyword === '补发') {
            const [tRaw, ...rest] = body.split(/[｜|]/).map(s => s.trim());
            const text = rest.join('｜').trim();
            const at = parseClockOnDate(tRaw, dateStr, offsetMinutes);
            if (at != null && text) {
                messages.push({ scheduledAt: at, text, kind: 'routine' });
            }
        }
    }

    slots.sort((a, b) => a.time.localeCompare(b.time));
    messages.sort((a, b) => a.scheduledAt - b.scheduledAt);
    if (compressed) {
        const kept = messages.filter(m => m.scheduledAt <= now).slice(0, 2);
        kept.push({ scheduledAt: now, text: greeting || '这几天忙什么去了，怎么没见你回消息？', kind: 'absent_followup' });
        return { slots, messages: kept, longAbsenceSummary: longAbsenceSummary || '这几天一直在处理手头的事', greeting };
    }
    return { slots, messages, longAbsenceSummary, greeting };
}

export function parseRewriteReply(raw, expectedIds = []) {
    const tokens = tokenize(stripThinking(raw), 'rewrite');
    const out = new Map();
    for (const { keyword, args, body } of tokens) {
        if (keyword === '换头像' && out.size) [...out.values()].at(-1).choice = body;
        if (!/^\d+$/.test(args)) continue;
        if (keyword === '改写' && body) out.set(args, { op: 'rewrite', text: body });
        if (keyword === '作废') out.set(args, { op: 'void' });
        if (keyword === '保留') out.set(args, { op: 'keep' });
    }
    if (!out.size && expectedIds.length === 1 && tokens.length === 1 && !tokens[0].keyword) {
        out.set(expectedIds[0], { op: 'rewrite', text: tokens[0].body });
    }
    return out;
}
