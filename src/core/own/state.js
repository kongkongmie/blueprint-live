// TA 自己改的状态和拍一拍后缀：手动改和模型改共用一套规则。person.own[key] = { text, at, hold }，at 是哪次改的，hold 是手动改后多久不许模型动。
import { MANUAL_HOLD } from '../avatar/state.js';
import { OWN_LIMIT, ownValue } from '../../memory/own-line.js';
import { netNote } from '../net-name.js';
import { promptLabel } from '../../memory/prompts.js';

export const OWN_KEYS = Object.keys(OWN_LIMIT);
export const ownText = (person, key) => person?.own?.[key]?.text ?? '';
export const canOwn = (person, key, now) => !!person && person[key + 'Auto'] !== false && !(person.own?.[key]?.hold > now);

export function setOwn(person, key, text, at, manual = false) {
    (person.own ??= {})[key] = { text, at, ...(manual && { hold: at + MANUAL_HOLD }) };
}

/** 模型写的几行 → 真要改的：[{ id, mood?, pat? }]。关了的、刚手动改过的、没变的都不算。 */
export function takeOwn(lines, contacts, fallbackId, now) {
    const out = new Map();
    for (const { key, body, from } of lines ?? []) {
        const id = from || fallbackId, text = ownValue(key, body);
        if (text == null || !canOwn(contacts[id], key, now)) continue;
        out.set(id, { ...out.get(id), id, [key]: text });
    }
    return [...out.values()].flatMap(change => {
        const kept = OWN_KEYS.filter(key => key in change && change[key] !== ownText(contacts[change.id], key));
        return kept.length ? [{ id: change.id, ...Object.fromEntries(kept.map(key => [key, change[key]])) }] : [];
    });
}

// 改动挂在消息上，找过一次就记着（存档里的列表是冻结的）。
const found = new WeakMap();
function changesIn(list) {
    if (!list) return [];
    const known = found.get(list);
    if (known) return known;
    const rows = list.filter(m => m?.own).map(m => ({ own: m.own, at: m.ownAt ?? m.createdAt }));
    if (Object.isFrozen(list)) found.set(list, rows);
    return rows;
}

/** 只改组合视图；删消息、切分支后，剩下哪几次就按哪几次算。 */
export function replayOwn(contacts, threads) {
    const rows = Object.values(threads ?? {}).flatMap(thread => [thread.archivedOwn, thread.hotMessages].flatMap(changesIn));
    for (const { own, at } of rows.sort((a, b) => a.at - b.at)) for (const change of own) {
        const person = contacts[change.id];
        if (!person) continue;
        for (const key of OWN_KEYS) {
            const now = person.own?.[key];
            if (key in change && !(now?.hold && at <= now.at)) setOwn(person, key, change[key], at);
        }
    }
    return contacts;
}

/** 把改动挂到这一轮的气泡上：优先 TA 自己最后那条；一条实在的气泡都没有，就交给调用方另找地方。 */
export function hangOwn(bubbles, changes) {
    const solid = bubbles.filter(b => !['forward', 'receipt', 'avatarChoice', 'retract'].includes(b.kind));
    if (!solid.length) return changes;
    for (const change of changes) {
        const bubble = solid.findLast(b => b.from === change.id) ?? solid.at(-1);
        (bubble.changes ??= []).push(change);
    }
    return [];
}

/** 拍一拍要记下当时的后缀：被拍的是谁就用谁的。没设过就什么都不加，和以前一样。 */
export function patSuffix(state, payload, contact) {
    if (payload.kind !== 'poke' || !contact) return {};
    const people = (contact.participantIds ?? [contact.id]).map(id => state.contacts[id]).filter(Boolean);
    const who = contact.kind !== 'group' ? state.contacts[contact.id] ?? contact
        : people.find(c => c.id === payload.targetId) ?? people.find(c => c.name === payload.target);
    const suffix = ownText(who, 'pat');
    return suffix ? { target: who.name, suffix } : {};
}
export const myPat = user => { const suffix = ownText(user, 'pat'); return suffix ? { suffix } : {}; };

/** 给模型看的：现在的状态和后缀，加上这一轮还能不能改、谁开了双语气泡；给了 who（我是谁）就带上网名。没有就是空的。 */
export function ownPrompt(settings, contacts, ids, now, who) {
    const lines = ids.flatMap(id => {
        const c = contacts[id], mood = ownText(c, 'mood'), pat = canOwn(c, 'pat', now) && ownText(c, 'pat');
        return [mood && promptLabel(settings, 'ownMood', { name: c.name }) + mood, pat && promptLabel(settings, 'ownPat', { name: c.name }) + pat].filter(Boolean);
    });
    if (who) lines.unshift(...[netNote(settings, who.user, who.name)].filter(Boolean));
    return { note: lines.join('\n'), can: { ...Object.fromEntries(OWN_KEYS.map(key => [key, ids.some(id => canOwn(contacts[id], key, now))])),
        bilingual: ids.map(id => contacts[id]).filter(c => c?.bilingual).map(c => c.name).join('、') } };
}
