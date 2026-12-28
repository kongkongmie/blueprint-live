// 微博小号。记录存在动态数据的 feed.alts 里（键 = 联系人 id，用户自己是 me），跟着这段人生、这条楼层路径走。
//   alt = { id, handle, bio, reason, seed, history: [曾用名], renamedSeq, discovered: 'no'|'quiet'|'open', told: [联系人 id，仅用户的小号] }
// 帖子作者只存 { kind: 'alt', key, name }，不带 contactId：忘了处理的地方也只会露出昵称，不会泄底。
import { newId } from '../core/uuid.js';
import { appLabel } from './feed-names.js';
export const MY_ALT = 'me';
const SUFFIX = /^(.+?)\s*[（(]\s*小号\s*[)）]$/;
const RENAME_AFTER_POSTS = 3;

const clean = (text, size) => Array.from(String(text ?? '').replace(/[@｜|「」\s]+/g, ' ').trim()).slice(0, size).join('').trim();
const same = (a, b) => String(a ?? '').normalize('NFKC').toLowerCase().trim() === String(b ?? '').normalize('NFKC').toLowerCase().trim();
const seq = id => Number(String(id).slice(1)) || 0;

export const altsOf = feed => feed?.alts ?? {};
/** 用户本人发的，大号小号都算。只用于界面归属，不能拿去给模型写「用户」。 */
export const ownedByUser = author => author?.kind === 'me' || (author?.kind === 'alt' && author.key === MY_ALT);
export const altAuthor = (feed, key) => ({ kind: 'alt', key, name: altsOf(feed)[key].handle });
export const authorName = (feed, author) => (author.kind === 'alt' ? altsOf(feed)[author.key]?.handle : null) ?? author.name;
const findContact = (contacts, name) => Object.values(contacts).find(c => same(c.name, name) || same(c.remark, name));
const findHandle = (feed, name) => Object.entries(altsOf(feed))
    .find(([, alt]) => [alt.handle, ...alt.history].some(h => same(h, name)))?.[0];

/** 作者写成「真名（小号）」、昵称或曾用名时认出是谁的号；都不是返回 null。 */
export function matchAlt(feed, contacts, name) {
    const base = SUFFIX.exec(name.trim())?.[1];
    if (!base && findContact(contacts, name)) return null;
    const key = (base && findContact(contacts, base)?.id) || findHandle(feed, base ?? name);
    return base || key ? { key: key ?? null } : null;
}

function taken(feed, contacts, myNames, handle, key) {
    return ['用户', '我', ...myNames].some(name => name && same(name, handle)) || !!findContact(contacts, handle)
        || Object.entries(altsOf(feed)).some(([k, alt]) => k !== key && [alt.handle, ...alt.history].some(h => same(h, handle)))
        || feed.posts.some(p => [p, ...p.comments].some(item => item.author.kind === 'npc' && same(item.author.name, handle)));
}

export function openAlt(feed, { contacts, userName, netName, key, handle, bio, reason }) {
    const name = clean(handle, 16);
    if (!name || altsOf(feed)[key] || SUFFIX.test(name) || taken(feed, contacts, [userName, netName], name, key)) return null;
    feed.alts ??= {};
    return (feed.alts[key] = { id: 'a' + newId().slice(0, 8), handle: name, bio: clean(bio, 60), reason: clean(reason, 80),
        seed: name, history: [], renamedSeq: feed.postSeq, discovered: 'no', ...(key === MY_ALT && { told: [] }) });
}

/** 昵称可以换，号还是同一个。角色至少发过三条才能再换，免得每次都换。 */
export function renameAlt(feed, { contacts, userName, netName, key, handle }) {
    const alt = altsOf(feed)[key];
    const name = clean(handle, 16);
    if (!alt || !name || same(name, alt.handle) || SUFFIX.test(name) || taken(feed, contacts, [userName, netName], name, key)) return null;
    if (key !== MY_ALT && feed.posts.filter(p => p.author.kind === 'alt' && p.author.key === key && seq(p.id) > alt.renamedSeq).length < RENAME_AFTER_POSTS) return null;
    alt.history = [...alt.history.filter(h => !same(h, name)), alt.handle].slice(-10);
    alt.handle = name;
    alt.renamedSeq = feed.postSeq;
    return alt;
}

// 界面拿到的作者：没认出来之前，没有任何能对上联系人的字段。
function publicAuthor(feed, author) {
    if (author.kind !== 'alt') return author;
    const alt = altsOf(feed)[author.key];
    if (!alt) return { kind: 'npc', name: author.name };
    return { kind: 'alt', altId: alt.id, name: alt.handle, seed: alt.seed, bio: alt.bio, history: [...alt.history],
        ...(author.key === MY_ALT ? { mine: true } : alt.discovered !== 'no' && { contactId: author.key, discovered: alt.discovered }) };
}
export function publicPost(feed, post) {
    return { ...post, author: publicAuthor(feed, post.author),
        ...(post.original && { original: { ...post.original, author: publicAuthor(feed, post.original.author) } }),
        comments: post.comments.map(c => ({ ...c, author: publicAuthor(feed, c.author) })) };
}

/** 写进提示词的小号说明。keys 之外的号一个字都不提。 */
export function altNotes(feed, contacts, keys, snippet) {
    const alts = altsOf(feed), app = appLabel(feed, 'weibo');
    const lines = keys.filter(key => alts[key] && contacts[key]).map(key => {
        const alt = alts[key], name = contacts[key].name;
        const recent = feed.posts.filter(p => p.author.kind === 'alt' && p.author.key === key).slice(keys.length > 1 ? -2 : -5);
        return [`${name}的${app}小号：昵称「${alt.handle}」${alt.bio ? `，简介「${alt.bio}」` : ''}${alt.reason ? `，开它是因为${alt.reason}` : ''}`,
            alt.history.length && `曾用名 ${alt.history.map(h => `「${h}」`).join('')}`,
            recent.length && `最近发过：${recent.map(p => `「${snippet(p)}」`).join('')}`,
            alt.discovered === 'open' ? `用户已经当面说破，知道这个号是${name}；别人仍不知道` : `除了${name}没人知道，包括用户`,
        ].filter(Boolean).join('。') + '。';
    });
    const mine = alts[MY_ALT];
    const told = (mine?.told ?? []).filter(id => keys.includes(id) && contacts[id]).map(id => contacts[id].name);
    if (told.length) lines.push(`${app}账号「${mine.handle}」是用户的小号，用户只告诉了${told.join('、')}；其他人只当是陌生人。`);
    return lines;
}
