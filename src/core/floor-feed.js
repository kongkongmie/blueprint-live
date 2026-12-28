// 同层动态：每次发帖、评论、点赞、刷新都作为本层 `feed:` 记录写进楼层，
// 读取时按当前路径重放成与人生里的 feed 相同的结构，换候选、看历史楼、回退自然跟随。
//   { feed: { op: 'post', post } | { op: 'comment', postId, comment } | { op: 'like', postId, name, on, mine? }
//           | { op: 'alt', key, alt } | { op: 'action', action } | { op: 'consumed', ids } | { op: 'refresh', at } }
import { newId } from './uuid.js';
import { ownedByUser } from '../social/feed-alts.js';
import { appInfo, DEFAULT_NAMES, postPhrase } from '../social/feed-names.js';
import { applyFeed, emptyFeed, feedAudience } from '../social/feed-store.js';
import { FLOOR_KEY, readFloor } from '../storage/floor-replay.js';
import { LiveError } from './errors.js';

export const MAX_GENERATED_PER_FLOOR = 120;
const reject = message => new LiveError('rejected', message);
const uuid = () => newId();
const isMine = item => item?.author?.kind === 'me';
const number = id => Number(String(id).slice(1)) || 0;
const clip = (text, size) => Array.from(String(text ?? '')).slice(0, size).join('');
const itemKey = (post, comment) => (comment ? `${post.id}/${comment.id}` : post.id);

export function replayFeed(events, seen = []) {
    const feed = emptyFeed();
    const posts = new Map();
    for (const { feed: op } of events) {
        if (!op) continue;
        const post = posts.get(op.postId);
        if (op.op === 'post' && !posts.has(op.post.id)) {
            const weibo = op.post.app === 'weibo';
            const next = { ...structuredClone(op.post), likes: [], comments: [], mine: { liked: false, commented: false },
                ...(weibo && { reposts: 0, likeCount: 0 }) };
            posts.set(next.id, next);
            feed.posts.push(next);
            const original = posts.get(next.original?.id);
            if (original) original.reposts = (original.reposts ?? 0) + 1;
            feed.postSeq = Math.max(feed.postSeq, number(next.id));
        } else if (op.op === 'comment' && post) {
            const comment = structuredClone(op.comment);
            if (comment.replyTo && !post.comments.some(c => c.id === comment.replyTo)) continue;
            post.comments.push(comment);
            if (ownedByUser(comment.author)) post.mine.commented = true;
            feed.commentSeq = Math.max(feed.commentSeq, number(comment.id));
        } else if (op.op === 'like' && post) {
            post.likes = post.likes.filter(name => name !== op.name);
            if (op.on) post.likes.push(op.name);
            if (op.mine) Object.assign(post.mine, { liked: op.on, likeName: op.name });
            if (post.app === 'weibo') post.likeCount = post.likes.length;
        } else if (op.op === 'alt') {
            feed.alts[op.key] = structuredClone(op.alt);
        } else if (op.op === 'action' && posts.has(op.action.postId)) {
            feed.actions.push({ ...op.action });
        } else if (op.op === 'consumed') {
            feed.actions = feed.actions.filter(a => !op.ids.includes(a.id));
        } else if (op.op === 'refresh') {
            feed.lastRefreshAt = op.at;
        }
    }
    const read = new Set(seen);
    for (const post of feed.posts) {
        for (const item of [null, ...post.comments]) {
            if (!ownedByUser((item ?? post).author) && !read.has(itemKey(post, item))) feed.unread[post.app]++;
        }
    }
    return feed;
}

/** 本楼 phone 摘要里的动态句子：只写用户参与过的，和主角自己发的。 */
export function feedNotes(replay, index) {
    const posts = new Map(replayFeed(replay.events ?? []).posts.map(p => [p.id, p]));
    const who = item => (isMine(item) ? '用户' : item.author.name);
    return (replay.events ?? []).flatMap(({ feed: op, floorIndex }) => {
        if (floorIndex !== index || !op || !['post', 'comment'].includes(op.op)) return [];
        const post = posts.get(op.op === 'post' ? op.post.id : op.postId);
        if (!post) return [];
        const app = op.appName || DEFAULT_NAMES[post.app]; // 写这条时应用叫什么
        const scope = Array.isArray(post.visibleTo) ? '部分可见' : '公开';
        const text = value => clip(String(value ?? '').replace(/\s+/g, ' '), 60) || '（图片）';
        if (op.op === 'post') {
            return isMine(post) || post.lead ? [`${scope}｜${who(post)}${postPhrase(app)}：“${text(post.text)}”`] : [];
        }
        const comment = op.comment;
        const parent = post.comments.find(c => c.id === comment.replyTo);
        const toUser = comment.author.kind === 'contact' && (isMine(post) || isMine(parent));
        return isMine(comment) || toUser
            ? [`${scope}｜${who(comment)}评论${who(post)}${op.appName ? `在${app}的帖子` : `的${app}`}：“${text(comment.text)}”`] : [];
    });
}

function cleanPost({ likes, comments, mine, reposts, likeCount, images, ...post }, extra) {
    const own = ownedByUser(post.author);
    const pics = images?.map(({ src, desc }) => ({ desc, ...(src && !src.startsWith('data:') && { src }) }));
    return { ...post, ...extra, ...(!own && { text: clip(post.text, 500) }), ...(pics?.length && { images: pics }) };
}

/** 把动态服务改过的 feed 与改前对比，得出要写进本层的记录。 */
export function diffFeed(before, after, { lead, storyTime } = {}) {
    const ops = Object.entries(after.alts ?? {}).filter(([key, alt]) => JSON.stringify(alt) !== JSON.stringify(before.alts?.[key]))
        .map(([key, alt]) => ({ op: 'alt', key, alt }));
    const old = new Map(before.posts.map(p => [p.id, p]));
    const stamp = item => ({ ...(storyTime && { storyTime }), ...(lead && item.author.contactId === lead && { lead: true }) });
    const named = app => { const { name } = appInfo(after, app); return name && { appName: name }; };
    for (const post of after.posts) {
        const prior = old.get(post.id);
        if (!prior) ops.push({ op: 'post', post: cleanPost(post, stamp(post)), ...named(post.app) });
        const known = new Set(prior?.comments.map(c => c.id));
        for (const comment of post.comments) {
            if (known.has(comment.id)) continue;
            ops.push({ op: 'comment', postId: post.id, ...named(post.app), comment: { ...comment, ...stamp(comment),
                ...(!ownedByUser(comment.author) && { text: clip(comment.text, 200) }) } });
        }
        const had = prior?.likes ?? [];
        const mineChanged = post.mine.liked !== !!prior?.mine.liked;
        const mineName = post.mine.likeName ?? prior?.mine.likeName;
        for (const [names, other, on] of [[post.likes, had, true], [had, post.likes, false]]) {
            for (const name of names.filter(n => !other.includes(n))) {
                ops.push({ op: 'like', postId: post.id, name, on, ...(mineChanged && name === mineName && { mine: true }) });
            }
        }
    }
    for (const action of after.actions) {
        if (typeof action.id === 'number') ops.push({ op: 'action', action: { ...action, id: uuid() } });
    }
    const left = new Set(after.actions.map(a => a.id));
    const consumed = before.actions.filter(a => !left.has(a.id)).map(a => a.id);
    if (consumed.length) ops.push({ op: 'consumed', ids: consumed });
    if (after.lastRefreshAt !== before.lastRefreshAt) ops.push({ op: 'refresh', at: after.lastRefreshAt });
    return ops;
}

// 编号要避开所有楼、所有候选和可撤销的回退记录，切换时旧编号不会指到别的帖子。
function highestIds(rows) {
    let postSeq = 0;
    let commentSeq = 0;
    for (const row of rows) {
        for (const extra of [row?.extra, ...(row?.swipe_info ?? []).map(info => info?.extra)]) {
            const floor = extra?.[FLOOR_KEY];
            for (const entry of [...(floor?.entries ?? []), ...(floor?.rolledBack?.entries ?? []).map(item => item.entry)]) {
                // 所有回复候选共享编号空间，避免切回旧回复后，评论和已读状态串到新帖。
                const records = entry?.type === 'round' ? entry.replies.flatMap(reply => reply.events ?? []) : entry?.events ?? [];
                for (const { feed: op } of records) {
                    if (op?.op === 'post') postSeq = Math.max(postSeq, number(op.post.id));
                    if (op?.op === 'comment') commentSeq = Math.max(commentSeq, number(op.comment.id));
                }
            }
        }
    }
    return { postSeq, commentSeq };
}

// 动态和本轮回复一起提交，不能在聊天持锁时另起一次写入。
export function chatFeedEvents(state, lines, { rows, threadId, lead, userName, netName, limits, actionIds, at, storyTime }) {
    const next = Object.assign(structuredClone(state.feed), highestIds(rows));
    const result = applyFeed(next, lines, {
        contacts: state.contacts, threads: state.threads, storyHome: state.storyHome, appData: state.appData, cardFiles: state.cardFiles, ids: feedAudience(state, threadId), source: 'chat-round', userName, netName, limits, at,
    });
    if (!result.posts && !result.comments && !result.likes && !result.alts) return [];
    next.actions = next.actions.filter(a => !actionIds.includes(a.id));
    return diffFeed(state.feed, next, { lead, storyTime }).map(op => ({ id: uuid(), feed: op }));
}

// 超出上限时从最旧的生成记录裁起；用户回应过的帖子所在记录保留。
function overflow(floor, events, incoming) {
    const touched = new Set();
    for (const { feed: op } of events) {
        if (op?.op === 'comment' && ownedByUser(op.comment.author)) touched.add(op.postId);
        if (op?.op === 'like' && op.mine) touched.add(op.postId);
        if (op?.op === 'post' && ownedByUser(op.post.author) && op.post.original) touched.add(op.post.original.id);
    }
    const generated = (floor?.entries ?? []).filter(e => /^feed:gen:/.test(e.id));
    let total = incoming + generated.reduce((sum, e) => sum + e.events.length, 0);
    const prune = [];
    for (const entry of generated) {
        if (total <= MAX_GENERATED_PER_FLOOR) break;
        if (entry.events.some(({ feed: op }) => op?.op === 'alt' || touched.has(op?.post?.id ?? op?.postId))) continue;
        prune.push(entry.id);
        total -= entry.events.length;
    }
    return prune;
}

export function createFloorFeed({ kernel, host, store, session, status, storyTime, changed, locked, whenFree }) {
    const chatState = chatId => store.getChatState(chatId);
    const active = () => {
        const st = status();
        return st.active && st.gated ? st : null;
    };
    const path = st => session.read({ through: st.floorIndex, limit: 0 }).events;
    /** 帖子跟着楼层，应用名跟着这段聊天。 */
    const view = (events, chatId) => {
        const { floorFeedSeen, feed } = chatState(chatId);
        return { ...replayFeed(events, floorFeedSeen), ...(feed?.apps && { apps: feed.apps }) };
    };

    function writable() {
        kernel.guard();
        const st = active();
        if (!st) throw reject('当前楼层没有可写的动态');
        if (st.historical) throw reject(st.note);
        if (st.generating) throw reject('正文正在生成，请等本层落定后再操作');
        if (st.readOnly) throw reject(st.note);
        return st;
    }

    /** 同一聊天、楼层、候选与正文的指纹；晚到的请求靠它丢弃。 */
    function signature() {
        const st = active();
        if (!st) return null;
        const row = host.getChat()[st.floorIndex];
        const id = row.swipe_id ?? 0;
        return JSON.stringify([st.chatId, st.floorIndex, id, row.swipe_info?.[id]?.send_date ?? row.send_date ?? null]);
    }

    async function write(fn, { kind = '' } = {}) {
        await whenFree();
        const st = writable();
        const snapshot = session.current();
        if (snapshot?.floorIndex !== st.floorIndex) throw reject('只有当前剧情最新正文楼可以操作动态');
        const events = path(st);
        const feed = view(events, st.chatId);
        Object.assign(feed, highestIds(host.getChat()));
        const before = structuredClone(feed);
        const result = fn(feed);
        const ops = diffFeed(before, feed, { lead: st.contactId, storyTime: storyTime()?.text });
        if (!ops.length) return result;
        const prune = kind ? overflow(readFloor(host.getChat()[st.floorIndex]), events, ops.length) : [];
        await locked(async () => {
            const saved = await session.commit(snapshot, { type: 'event', prune, entry: {
                id: `feed:${kind ? `${kind}:` : ''}${uuid()}`, events: ops.map(op => ({ id: uuid(), feed: op })),
            } });
            if (saved.ok) return;
            if (saved.reason === 'backup-failed') throw reject('首次同层备份失败，原记录已保留');
            if (saved.reason === 'save-failed') throw reject('动态保存失败，原记录已保留，请稍后再试');
            throw reject('当前聊天、楼层、候选或记录已变化，请刷新后重试');
        });
        changed();
        return result;
    }

    // 已读只记在聊天里，不改正文楼。
    async function markRead(app) {
        const st = active();
        const keys = view(path(st), st.chatId).posts.filter(p => !app || p.app === app)
            .flatMap(p => [null, ...p.comments].map(c => itemKey(p, c)));
        await store.mutateChat(chat => {
            chat.floorFeedSeen = [...new Set([...(chat.floorFeedSeen ?? []), ...keys])].slice(-1000);
        }, st.chatId);
    }

    return {
        active, writable, signature, write, markRead, view,
        read: () => { const st = active(); return st ? view(path(st), st.chatId) : null; },
    };
}
