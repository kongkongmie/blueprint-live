import { authorContact, visibleBondPost } from '../core/bond/feed.js';
import { bondReason } from '../core/bond/state.js';
import { personLevel } from '../memory/person-level.js';
import { promptLabel } from '../memory/prompts.js';
import { altAuthor, altNotes, authorName, matchAlt, openAlt, ownedByUser, renameAlt } from './feed-alts.js';
import { appLabel } from './feed-names.js';
import { cleanLine } from '../media/link-card.js';
import { networkScope } from './feed-net.js';
import { REAL_MODES } from './feed-real.js';

/** NPC 动态多少：few = 只有联系人 / 卡里提到的熟人（旧行为，不追加规则）；normal 约三成；many 约五成。 */
export const NPC_LEVELS = ['few', 'normal', 'many'];

export function feedSettings(raw) {
    const limit = (n, max, min = 0, fallback = max) => Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
    // 上限 null = 不限（默认）。
    const cap = (n, max) => (n == null || n === '' || !Number.isFinite(Number(n)) ? null : limit(Number(n), max));
    return { enabled: raw?.enabled !== false, every: limit(raw?.every, 3, 1, 3),
        maxPosts: cap(raw?.maxPosts, 3), maxComments: cap(raw?.maxComments, 5),
        npcLevel: NPC_LEVELS.includes(raw?.npcLevel) ? raw.npcLevel : 'normal', alts: raw?.alts !== false,
        realNews: REAL_MODES.includes(raw?.realNews) ? raw.realNews : 'auto' };
}

export function emptyFeed() {
    return { posts: [], rounds: 0, lastRefreshAt: 0, actions: [], alts: {}, unread: { moments: 0, weibo: 0 },
        postSeq: 0, commentSeq: 0, actionSeq: 0 };
}

const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').replace(/\[/g, '【').replace(/\]/g, '】').trim();
const clip = (s, n) => Array.from(oneLine(s).slice(0, n * 2)).slice(0, n).join('');
const mine = item => item.author.kind === 'me';
const involved = post => ownedByUser(post.author) || post.mine.commented;
const cardMentions = (contact, name) => !!name && (contact?.profileDeck?.cards ?? []).some(card => card.enabled !== false
    && ['world', 'relations'].includes(card.kind) && `${card.content ?? ''}\n${card.note ?? ''}`.includes(name));

function knows(contacts, id, author) {
    const viewer = contacts[id];
    if (!viewer) return false;
    return author.kind === 'me' || (author.kind === 'contact' && (author.contactId === id ||
        !!viewer.relationships?.toOthers?.[author.contactId])) || cardMentions(viewer, author.name);
}

export function feedAudience(state, id) {
    const thread = state.threads?.[id];
    return thread?.kind === 'group' ? (thread.participantIds ?? []).filter(k => k !== 'me') : [id];
}

const canSee = (post, id) => post.app === 'weibo' || post.visibleTo == null ||
    post.visibleTo === 'all' || (Array.isArray(post.visibleTo) && post.visibleTo.includes(id));

// 群聊取交集。隐藏评论连同其回复、点赞名单均不能从侧面泄漏。
export function visiblePosts(state, ids) {
    const contacts = state.contacts ?? {}, network = networkScope(state);
    const out = [];
    for (const raw of state.feed?.posts ?? []) {
        const post = visibleBondPost(state.threads, raw, { viewers: ids, exclude: state.hiddenCardIds });
        if (!post) continue;
        if (post.app === 'weibo') { out.push(post); continue; }
        if (!ids.length || !ids.every(id => contacts[id] && canSee(post, id) && network.allows({ kind: 'contact', contactId: id }, post.author))) continue;
        const seen = new Set();
        const comments = post.comments.filter(c => {
            if ((c.replyTo && !seen.has(c.replyTo)) || !ids.every(id => network.active ? network.allows({ kind: 'contact', contactId: id }, c.author) : knows(contacts, id, c.author))) return false;
            seen.add(c.id);
            return true;
        });
        out.push({ ...post, comments, likes: [] });
    }
    return out;
}

export function visibleAcross(state, ids) {
    const all = new Map();
    for (const id of ids) for (const post of visiblePosts(state, [id])) {
        const old = all.get(post.id);
        all.set(post.id, old ? { ...post, comments: [...new Map([...old.comments, ...post.comments].map(c => [c.id, c])).values()].sort((a,b) => a.at - b.at) } : post);
    }
    return (state.feed?.posts ?? []).map(p => all.get(p.id)).filter(Boolean);
}
function resolveAuthor(feed, { contacts, name, app, userName, netName, allowNpc, altKeys, network, ids, across }) {
    if (['用户', '我', 'me', userName].includes(name)) return null;
    // 小号只上微博；用户的小号、这次请求没交代归属的小号，模型都不能代写。
    const alt = matchAlt(feed, contacts, name);
    if (alt) return app === 'weibo' && altKeys.includes(alt.key) && feed.alts?.[alt.key] ? altAuthor(feed, alt.key) : null;
    const scoped = network?.active ? network.match(name, { ids, across, app, allowNpc }) : null;
    if (scoped === false || scoped) return scoped || null;
    const match = Object.values(contacts).find(c => c.name === name || c.remark === name);
    const handle = app === 'weibo' ? { handle: name } : {};
    if (match) return { kind: 'contact', contactId: match.id, name: match.name, ...handle };
    if (netName && name === netName) return null; // 排在小号和联系人后面：撞名时算他们
    if (app === 'moments' && !allowNpc && !Object.values(contacts).some(c => cardMentions(c, name))) return null;
    return { kind: 'npc', name, ...handle };
}

function trim(feed, app) {
    const posts = feed.posts.filter(p => p.app === app);
    if (posts.length <= 150) return;
    // 全是受保护的记录时，优先保留用户内容。新生成的普通帖不会再挤掉它们。
    const drop = new Set(posts.filter(p => !involved(p)).slice(0, posts.length - 150).map(p => p.id));
    feed.posts = feed.posts.filter(p => !drop.has(p.id));
    feed.actions = feed.actions.filter(a => !drop.has(a.postId));
}

export function addPost(feed, { app, text, images, visibleTo = 'all', topic, original, real }, author, source, at) {
    const post = { id: 'p' + ++feed.postSeq, app, author, text, at, source, likes: [], comments: [],
        mine: { liked: false, commented: false }, ...(images?.length && { images }), ...(real && { real }),
        ...(app === 'moments' ? { visibleTo } : { reposts: 0, likeCount: 0, ...(topic && { topic }), ...(original && { original }) }) };
    feed.posts.push(post);
    trim(feed, app);
    return post;
}

export function addComment(feed, post, author, text, replyTo, at) {
    const comment = { id: 'c' + ++feed.commentSeq, author, text, at, ...(replyTo && { replyTo }) };
    post.comments.push(comment);
    if (ownedByUser(author)) post.mine.commented = true;
    return comment;
}

/** 这次请求里可以写谁的小号：单聊只有 TA 自己，群聊谁都不行；手动刷新由调用方给全。 */
export const altKeysFor = (contacts, ids, settings) => (settings?.alts === false || ids.length !== 1 ? [] : ids)
    .filter(id => contacts[id] && !contacts[id].isBrain);

// 只接受本轮可见的目标；再校验发言人，防止模型替不可见的联系人互动。
export function applyFeed(feed, lines, { contacts, threads, ids, userName, netName, source, at, limits, appData, cardFiles, storyHome, hiddenCardIds, across = false, altKeys = altKeysFor(contacts, ids, limits) }) {
    const state = { contacts, threads, feed, appData, cardFiles, storyHome, hiddenCardIds }, network = networkScope(state);
    const targets = new Map((across ? visibleAcross(state, ids) : visiblePosts(state, ids)).map(p => [p.id, p]));
    const blocked = (author, app) => bondReason(threads?.[authorContact(author)]?.bond, { channel: app });
    const result = { posts: 0, comments: 0, likes: 0, alts: 0, notifications: [] };
    // 本名、网名都算在叫我
    const mentions = text => [userName, netName].some(name => name && String(text).includes('@' + name));
    for (const item of lines) {
        if (item.type === 'alt-open' || item.type === 'alt-rename') {
            const key = altKeys.find(id => [contacts[id].name, contacts[id].remark].includes(item.name)) ?? matchAlt(feed, contacts, item.name)?.key;
            if (!altKeys.includes(key) || bondReason(threads?.[key]?.bond, { channel: 'weibo' })) continue;
            const change = item.type === 'alt-open' ? openAlt : renameAlt;
            if (change(feed, { ...item, contacts, userName, netName, key })) result.alts++;
            continue;
        }
        let post = feed.posts.find(p => p.id === item.postId);
        const app = item.app ?? post?.app;
        if (!app) continue;
        const author = resolveAuthor(feed, { contacts, name: item.name, app, userName, netName, altKeys, network, ids, across,
            allowNpc: limits?.npcLevel !== 'few' && item.type === 'post' });
        if (!author || blocked(author, app) || (item.type !== 'post' && bondReason(threads?.[authorContact(author)]?.bond))) continue;
        if (item.type === 'post') {
            if (personLevel(contacts, authorContact(author), 'postAmount') === 'none') continue; // 选了「不发」，小号也算
            if (limits.maxPosts != null && result.posts >= limits.maxPosts) continue;
            post = addPost(feed, item, author, source, at);
            if (!feed.posts.includes(post)) continue;
            result.posts++;
            if (author.kind === 'contact' && mentions(post.text)) result.notifications.push({ app, postId: post.id, name: author.name, text: post.text, mention: true });
            for (const reply of item.replies ?? []) {
                if (limits.maxComments != null && result.comments >= limits.maxComments) break;
                const by = resolveAuthor(feed, { contacts, name: reply.name, app, userName, netName, altKeys, network, ids, across });
                if (!by || bondReason(threads?.[authorContact(by)]?.bond) || (app === 'moments' && !network.allows(by, post.author))) continue;
                addComment(feed, post, by, reply.text, undefined, at);
                result.comments++;
            }
        } else {
            const target = targets.get(item.postId);
            if (!post || !target || !canSee(post, author.contactId) || (app === 'moments' && !network.allows(author, post.author))) continue;
            if (item.type === 'like') {
                if (network.active && app === 'moments') {
                    const key = author.contactId || JSON.stringify([author.netId, author.name]);
                    post.likeActors ??= [];
                    if (post.likeActors.includes(key)) continue;
                    post.likeActors.push(key);
                } else if (post.likes.includes(author.name)) continue;
                post.likes.push(author.name);
                if (app === 'weibo') post.likeCount++;
                result.likes++;
            } else {
                if (limits.maxComments != null && result.comments >= limits.maxComments) continue;
                const parent = target.comments.find(c => c.id === item.replyTo);
                if (item.replyTo && (!parent || (app === 'moments' && (network.active ? !network.allows(author, parent.author) : author.contactId && !knows(contacts, author.contactId, parent.author))))) continue;
                const c = addComment(feed, post, author, item.text, item.replyTo, at);
                if (author.kind === 'contact' && (ownedByUser(post.author) || ownedByUser(parent?.author) || mentions(c.text))) {
                    result.notifications.push({ app, postId: post.id, commentId: c.id, name: author.name, text: c.text });
                }
                result.comments++;
            }
        }
        feed.unread[app]++;
    }
    feed.lastRefreshAt = at;
    return result;
}

export function rememberAction(feed, post, op, commentId) {
    feed.actions.push({ id: ++feed.actionSeq, postId: post.id, op, commentId });
}

function snippet(p, nameOf = author => author.name) {
    // 热点标题是外面抓来的字，进提示词前再清一遍；正文就是标题时不重复。
    const link = real => real && '链接《' + cleanLine(real.title, 80) + '》';
    const own = p.real && p.text !== p.real.title && link(p.real);
    return [p.text, own, p.topic, p.images?.map(i => '图：' + i.desc).join('、'),
        p.original && '转自' + nameOf(p.original.author) + '：' + [p.original.text, link(p.original.real)].filter(Boolean).join(' ')].filter(Boolean).join(' ');
}

export function feedAttachment(state, contactId, postId) {
    if (!postId) return {};
    const p = state.feed?.posts.find(p => p.id === postId);
    if (!p) throw new Error('这条动态已经不在当前剧情里了');
    if (p.author.kind === 'alt' && p.author.key === contactId && state.feed.alts?.[contactId]?.discovered === 'open') {
        return { feedPost: { id: p.id, app: p.app, label: appLabel(state.feed, 'weibo') + '小号 @' + authorName(state.feed, p.author) + ' ', text: clip(snippet(p), 120) } };
    }
    if (p.author.kind !== 'contact' || p.author.contactId !== contactId) throw new Error('请向原帖作者发消息');
    return { feedPost: { id: p.id, app: p.app, label: appLabel(state.feed, p.app), text: clip(snippet(p), 120) } };
}

// 字符数保守计费（每个码点最多 1 个项目估算 token）。只确认实际放进请求的动作。
export function feedContext(state, ids, settings, altKeys = altKeysFor(state.contacts ?? {}, ids, settings?.feed), { across = false } = {}) {
    const network = networkScope(state);
    // 能写的小号标「真名（小号）」，其余小号只露昵称，和路人一样。
    const nameOf = a => (a.kind === 'alt' && altKeys.includes(a.key) ? state.contacts[a.key].name + '（小号）' : network.active && across && a.kind !== 'alt' ? network.display(a) : authorName(state.feed, a));
    const posts = across ? visibleAcross(state, ids) : visiblePosts(state, ids);
    const map = new Map(posts.map(p => [p.id, p]));
    const recent = posts.slice(-8).reverse();
    const actions = [];
    for (const a of state.feed?.actions ?? []) {
        const p = map.get(a.postId);
        if (!p) continue;
        const c = p.comments.find(c => c.id === a.commentId);
        if (a.commentId && !c) continue;
        actions.push({ id: a.id, line: '<user>' + a.op + ' ' + p.id + (c ? ' ' + c.id + (c.replyTo ? '→' + c.replyTo : '') : '') +
            ' ' + clip(c?.text || snippet(p), 32) });
    }
    const lines = [], actionIds = [];
    const size = Math.floor(570 / (recent.length + Math.min(6, actions.length) || 1)) - 1;
    for (const p of recent) {
        const c = p.comments.at(-1);
        const head = p.id + ' ' + appLabel(state.feed, p.app) + ' @' + clip(nameOf(p.author), p.author.kind === 'alt' || across ? 21 : 8) + ' ';
        const reply = c ? ' ' + c.id + '@' + clip(nameOf(c.author), c.author.kind === 'alt' || across ? 21 : 6) + ' ' : '';
        const space = Math.max(0, size - head.length - reply.length);
        const body = clip(snippet(p, nameOf), c ? Math.ceil(space * 0.6) : space);
        lines.push(clip(head + body + (c ? reply + clip(c.text, Math.max(0, space - Array.from(body).length)) : ''), size));
    }
    let left = 570 - lines.reduce((n, line) => n + Array.from(line).length + 1, 0);
    for (const a of actions) {
        const line = clip(a.line, size);
        const cost = Array.from(line).length + 1;
        if (cost > left) break;
        lines.push(line);
        actionIds.push(a.id);
        left -= cost;
    }
    if (state.feed) lines.push(...altNotes(state.feed, state.contacts ?? {}, altKeys, p => clip(snippet(p), 40)));
    // 这份动态里看得见的联系人：在场的，加上露出名字的作者
    const authors = recent.flatMap(p => [p.author, p.comments.at(-1)?.author]).filter(a => a && (a.kind !== 'alt' || altKeys.includes(a.key))).map(authorContact);
    const people = [...new Set([...ids, ...authors])].filter(id => state.contacts?.[id] && !bondReason(state.threads?.[id]?.bond, { channel: 'weibo' }));
    const scopeNote = network.active && across ? '【朋友圈关系网】不同网互不可见，作者、点赞和评论只能同网；用户的帖子按可见范围，微博公开。署名有歧义时使用 姓名（网N）。' + '\n' + network.note : '';
    if (scopeNote) lines.push(scopeNote);
    return { people, text: lines.length ? [promptLabel(settings, 'feed'), ...lines].filter(Boolean).join('\n') : '', actionIds, count: lines.length };
}

export function feedMemories(posts, since = -1, feed = null) {
    return posts.filter(involved).flatMap(p => {
        const myComments = new Set(p.comments.filter(mine).map(c => c.id));
        const comments = p.comments.filter(c => mine(c) || mine(p) || myComments.has(c.replyTo));
        const last = comments.at(-1);
        if ((last?.at ?? p.at) <= since || (!mine(p) && !comments.some(mine))) return [];
        const line = appLabel(feed, p.app) + ' · ' + (mine(p) ? '用户' : clip(p.author.name, 20)) + '：' + clip(snippet(p), 60) +
            (last ? ' / ' + (mine(last) ? '用户' : clip(last.author.name, 20)) + '：' + clip(last.text, 60) : '');
        return [{ post: p, text: line, createdAt: last?.at ?? p.at, id: 'feed-' + p.id + '-' + (last?.id ?? 'post') }];
    });
}
