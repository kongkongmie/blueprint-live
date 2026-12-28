import { parseReply, stripThinking } from '../memory/line-protocol.js';
import { wholeTitle } from '../memory/reply-blocks.js';

const MEMBER_LINE = /^M([1-9]\d*)\s*[:：]\s*(.*)$/i;
// 弱模型会给署名加粗、加列表号或写成【名字】，名字对得上才算署名。
const DRESSED = /^(?:(?:[-+*•·]|\d+[.)、])\s*)?(?:\*\*|__)?\s*(?:[\[［【]\s*([^:：*\[\]［］【】]+?)\s*[\]］】]\s*(?:\*\*|__)?\s*[:：]?|([^:：*\[\]［］【】]+?)\s*(?:\*\*|__)?\s*[:：])\s*(?:\*\*|__)?\s*(.*)$/;
function dressedHead(line, known) {
    const title = wholeTitle(line);
    if (title && known(title)) return [line, title, ''];
    const [, boxed, plain, body] = DRESSED.exec(line) ?? [];
    return known(boxed ?? plain) ? [line, boxed ?? plain, body] : null;
}

function memberNames(group, contacts) {
    const seen = new Map();
    return group.participantIds.map(id => {
        const name = contacts[id]?.name || id;
        const count = (seen.get(name) ?? 0) + 1;
        seen.set(name, count);
        return count === 1 ? name : name + count;
    });
}

function memberBlocks(text, group, contacts, userName) {
    const aliases = new Map();
    for (const [i, name] of memberNames(group, contacts).entries()) {
        aliases.set(name, i + 1);
        const remark = contacts[group.participantIds[i]]?.remark;
        if (remark && !aliases.has(remark)) aliases.set(remark, i + 1);
    }
    const members = new Set(group.participantIds);
    // 不在群里的好友也别让模型替他说话
    const outside = new Set(Object.values(contacts).filter(c => !members.has(c.id) && c.kind !== 'group').flatMap(c => [c.name, c.remark]).filter(name => name && !aliases.has(name)));
    const mine = new Set([userName, '用户', '我'].filter(Boolean));
    const blocks = [];
    let current;
    for (const raw of stripThinking(text).split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        const match = MEMBER_LINE.exec(line);
        const plain = /^([^:：]+?)\s*[:：]\s*(.*)$/.exec(line);
        const known = name => aliases.has(name) || mine.has(name) || outside.has(name);
        const head = plain && known(plain[1]) ? plain : dressedHead(line, known) ?? plain;
        if (!match && head && (mine.has(head[1]) || outside.has(head[1]))) { current = null; continue; }
        const member = match ? Number(match[1]) : aliases.get(head?.[1]);
        if (member) {
            if (current?.member !== member) blocks.push(current = { member, lines: [] });
            const body = (match ?? head)[2];
            if (body) current.lines.push(body);
        } else if (current) current.lines.push(line);
    }
    return blocks;
}

export function groupsFrom(replay) {
    return Object.fromEntries(replay.events.filter(e => e.group).map(e => [e.group.id, e.group]));
}

export function groupRoster(group, contacts, personaOf) {
    return memberNames(group, contacts).map((name, i) => {
        const c = contacts[group.participantIds[i]];
        return [name, c && personaOf(c)].filter(Boolean).join('\n');
    }).join('\n');
}

/** 群回信 → { bubbles, candidates }：每条带上是谁发的，约定只取内容。 */
export function parseGroupReply(text, group, contacts, stickers, userName) {
    let retracted = false;
    const candidates = [];
    const bubbles = memberBlocks(text, group, contacts, userName).flatMap(block => {
        const from = group.participantIds[Number(block.member) - 1];
        if (!from) return [];
        const parsed = parseReply(block.lines.join('\n'), { stickers });
        candidates.push(...parsed.candidates);
        return parsed.bubbles.map(bubble => {
            const again = bubble.kind === 'retract' && retracted; // 一轮最多撤回一次
            retracted ||= bubble.kind === 'retract';
            return { ...bubble, ...(again && { kind: 'text' }), from, speaker: contacts[from]?.name ?? from };
        });
    });
    return { bubbles, candidates };
}
export const parseGroupBubbles = (...args) => parseGroupReply(...args).bubbles;
