import { knownMessage } from '../core/bond/state.js';
import { replayFloors } from '../storage/floor-replay.js';
import { describeTranscript } from './message-format.js';
import { richSentence } from './rich-sentence.js';
import { estimateTokens } from './prompt-builder.js';
import { promptLabel } from './prompts.js';

export const STORY_PHONE_BUDGET = 2000;
export const MAX_STORY_PHONE_BUDGET = 20000;
export const STORY_PHONE_PROMPT = 'blueprint-live-floor-d4';

export function normalizeStoryPhoneBudget(value) {
    const n = value == null || value === '' ? NaN : Number(value);
    return Number.isFinite(n) ? Math.min(MAX_STORY_PHONE_BUDGET, Math.max(0, Math.trunc(n))) : STORY_PHONE_BUDGET;
}

const safeLine = value => String(value ?? '').replace(/\s+/gu, ' ').replaceAll('{{', '｛｛').replaceAll('}}', '｝｝')
    .replaceAll('<', '＜').replaceAll('>', '＞');

export function buildStoryPhoneWindow(rows, { type, budget, userName, settings = null, visible = () => true } = {}) {
    const header = promptLabel(settings, 'storyPhone');
    const limit = normalizeStoryPhoneBudget(budget);
    const last = rows.at(-1);
    const replaceLast = (type === 'regenerate' || type === 'swipe') && last && !last.is_user;
    const beforeFloor = rows.length - Number(!!replaceLast);
    const { messages } = replayFloors(rows, { beforeFloor, limit: 0, dedupeMessages: false });
    const user = userName || rows.findLast(row => row?.is_user && row.name)?.name
        || messages.findLast(m => m.from === 'me' && m.speaker)?.speaker;
    const rounds = new Map();
    const seen = new Set();
    for (const message of messages) {
        const scope = message.visibility ?? 'private';
        if (!knownMessage(message) || !['private', 'group', 'public'].includes(scope)
            || ['retracted', 'inner_voice', 'sep', 'system_note'].includes(message.kind)
            || !visible(message)) continue;
        const rich = richSentence(message, user);
        const text = safeLine(rich || describeTranscript(message)).trim();
        if (!text) continue;
        const ref = message.storyImportRef;
        const key = ref ? JSON.stringify(['import', ref.chatId, ref.floor, ref.swipeId ?? 0, ref.lineIndex]) : message.id;
        if (seen.has(key)) continue;
        seen.add(key);
        const round = JSON.stringify([message.floorIndex, message.entryId]);
        if (!rounds.has(round)) rounds.set(round, []);
        const label = { private: '私聊', group: '群聊', public: '公开' }[scope];
        const name = safeLine(message.threadName || message.storyIdentity || message.threadId);
        const speaker = safeLine(message.speaker || message.senderName || (message.from === 'me' ? '用户' : '角色')) + (message.byUser ? `（${user || '用户'}拿 TA 手机发的）` : '');
        rounds.get(round).push(`[${label}｜${name}] ${speaker}${rich ? '' : '：'}${text}`);
    }

    let body = '';
    let count = 0;
    let tokens = 0;
    for (const [round, lines] of [...rounds].reverse()) {
        const [floor] = JSON.parse(round);
        const candidate = `\n\n〔第 ${floor} 楼 · ${lines.length} 条〕\n${lines.join('\n')}${body}`;
        const size = estimateTokens(header + candidate);
        if (size > limit) break;
        body = candidate;
        tokens = size;
        count += lines.length;
    }
    return { text: body ? (header + body).trim() : '', count, tokens, omitted: seen.size - count, budget: limit };
}
