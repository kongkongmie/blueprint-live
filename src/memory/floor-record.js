import { knownMessage } from '../core/bond/state.js';
import { agreementNotes } from '../core/floor-agreements.js';
import { feedNotes } from '../core/floor-feed.js';
import { peekNotes } from '../core/floor-peek.js';
import { describeMessagePlain } from './message-format.js';
import { notesOn, putNote } from './notebook.js';
import { richSentence, settlementNotes } from './rich-sentence.js';

// 约定类原话：取消、改期、说定。
const signals = [
    /取消|作废|改天再约|不去了|不来[了。！]|不能赴约|不用等|别等我/,
    /改期|改到|改成|换到|改在|推迟|延后|提前|移到|另约/,
    /说定|说好了|约好|赴约|答应|碰面|等你|我会到|[零一二两三四五六七八九十\d]+点(?:半)?(?:见|到|碰头|等)/,
];
export const isAgreementLine = text => signals.some(pattern => pattern.test(text));

// 只读取当前有效气泡，撤回和废案都不参与纪事。
export function floorChronicle(replay, index, userName) {
    const agreed = [...agreementNotes(replay, index).slice(-6), ...settlementNotes(replay, index).slice(-3), ...feedNotes(replay, index).slice(-6), ...peekNotes(replay, index).slice(-3)];
    const limit = Math.max(300, 1200 - (agreed.length ? agreed.join('；').length + 1 : 0));
    const withAgreed = text => [...agreed, text].filter(Boolean).join('；') || null;
    const joined = entries => entries.map(entry => entry.line).join('；');
    const entries = [];
    const conversations = new Map();
    const names = new Map();
    for (const m of replay.messages) {
        if (!knownMessage(m) || m.floorIndex !== index || m.kind === 'retracted' || m.kind === 'inner_voice' || m.visibility === 'internal' || m.byUser) continue; // 替 TA 发的那句由 peekNotes 写
        const note = m.kind === 'system_note' && !!m.targetId;
        // 同楼红包、转账的结果已写在那条消息里，回执不重复。
        if (note && replay.messages.some(t => t.id === m.targetId && t.floorIndex === index)) continue;
        const rich = note ? m.text : richSentence(m, userName || replay.messages.findLast(x => x.from === 'me' && x.speaker)?.speaker);
        const text = rich || describeMessagePlain(m);
        if (!text) continue;
        const scope = m.visibility === 'public' ? '公开' : m.visibility === 'group' ? '群聊' : '私聊';
        const audience = m.threadName || m.storyIdentity || m.threadId;
        const id = m.threadId || m.storyIdentity || audience;
        const key = JSON.stringify([scope, id]);
        const label = JSON.stringify([scope, audience]);
        if (!conversations.has(key)) conversations.set(key, []);
        if (!names.has(label)) names.set(label, new Map());
        const identities = names.get(label);
        if (!identities.has(key)) identities.set(key, identities.size + 1);
        const speaker = note ? '' : m.speaker ?? m.senderName ?? (m.from === 'me' ? '用户' : '角色');
        const entry = { text, rich: !!rich, scope, audience, speaker, key, label, order: entries.length, marked: m.markedForStory === true };
        entries.push(entry);
        conversations.get(key).push(entry);
    }

    const render = ({ scope, rich }, audience, speaker, text, excerpt = false) =>
        [scope, audience, `${speaker}${rich ? text : `：“${text}”`}${excerpt ? '〔节选〕' : ''}`].filter(Boolean).join('｜');
    const audienceOf = entry => {
        const identities = names.get(entry.label);
        return identities.size > 1 ? `${entry.audience}·会话${identities.get(entry.key)}` : entry.audience;
    };
    for (const entry of entries) entry.line = render(entry, audienceOf(entry), entry.speaker, entry.text);
    const original = joined(entries);
    if (original.length <= limit) return withAgreed(original);

    // 简记独立于 D4。先保各会话最近一条，再轮流选约定、变更、取消和标记/原话。
    const groups = [...conversations.values()].sort((a, b) => b.at(-1).order - a.at(-1).order);
    const latest = groups.map(group => group.at(-1));
    const events = groups.map(group => signals.map(pattern => group.findLast(entry => pattern.test(entry.text))));
    const quotes = groups.map(group => group.findLast(entry => entry.marked)
        ?? group.findLast(entry => /[“「][^”」]{4,}[”」]/.test(entry.text))
        ?? group.findLast(entry => entry.text.length >= 16 && entry.text.length <= 96 && /[。！❗]/.test(entry.text)));
    const selected = new Set();
    const omitted = '〔其余从略〕';
    const span = Math.min(96, Math.max(24, Math.floor(720 / groups.length)));
    let remaining = limit - omitted.length - 1;
    function keep(entry) {
        if (!entry || selected.has(entry)) return;
        const audience = audienceOf(entry);
        const shortAudience = audience?.length > 72 ? `${audience.slice(0, 60)}…${audience.slice(-10)}` : audience;
        const speaker = entry.speaker.length > 32 ? `${entry.speaker.slice(0, 31)}…` : entry.speaker;
        const match = signals.map(pattern => pattern.exec(entry.text)).find(Boolean);
        const start = Math.max(0, (match?.index ?? 0) - Math.floor(span / 3));
        const safeStart = /[\udc00-\udfff]/.test(entry.text[start] ?? '') ? start - 1 : start;
        const text = entry.text.slice(safeStart, safeStart + span).replace(/[\ud800-\udbff]$/, '');
        entry.line = render(entry, shortAudience, speaker, text, text.length < entry.text.length);
        const size = entry.line.length + 1;
        if (size > remaining) return;
        selected.add(entry);
        remaining -= size;
    }

    latest.forEach(keep);
    events.forEach(group => keep(group.find(Boolean)));
    quotes.forEach(keep);
    events.forEach(group => group.forEach(keep));
    for (let depth = 2; depth <= entries.length && remaining > 12; depth++) {
        let found = false;
        for (const group of groups) {
            const entry = group.at(-depth);
            if (!entry) continue;
            keep(entry);
            found = true;
        }
        if (!found) break;
    }
    const lines = joined([...selected].sort((a, b) => a.order - b.order));
    return withAgreed(selected.size === entries.length ? lines : [lines, omitted].filter(Boolean).join('；'));
}

export function floorMemory(replay, ids) {
    const thread = { notebook: [], relationNow: {}, knowsUser: {} }; // 这条路径上没动过「自动记事」就不带 autoNotes，沿用联系人原来的
    for (const { memory, threadId, floorIndex, swipeId, replyId } of replay.events) {
        if (!memory || !ids.includes(threadId)) continue;
        const origin = { floorIndex, swipeId: swipeId ?? null, replyId: replyId ?? null };
        if (memory.notes && notesOn(thread)) {
            for (const note of memory.notes) {
                try {
                    const item = putNote(thread, note, 'phone', memory.at);
                    if (item) {
                        if (note.recordId && !item.floorSource) item.id = note.recordId;
                        item.floorSource = origin;
                    }
                } catch {
                    // 单条模型建议无效时，保留其余记录。
                }
            }
        }
        for (const key of ['relationNow', 'knowsUser']) {
            if (memory[key]) thread[key] = { ...structuredClone(memory[key]), floorSource: origin };
        }
        for (const note of memory.noteChanges ?? []) {
            const index = thread.notebook.findIndex(n => n.id === note.id);
            const item = { ...structuredClone(note), floorSource: origin };
            if (index < 0) thread.notebook.push(item);
            else thread.notebook[index] = item;
        }
        if (memory.autoNotes != null) thread.autoNotes = !!memory.autoNotes;
    }
    return thread;
}
