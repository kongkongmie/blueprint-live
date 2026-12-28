// 动态的阅读视图。不修改快照，不把整个联系人档案带进帖子。
import { nameBook } from '../core/names.js';
import { authorKey, followed, isSelf } from '../social/feed-follow.js';
import { appLabel, postPhrase } from '../social/feed-names.js';
export { authorKey, isSelf } from '../social/feed-follow.js';
export { ABOUT_MAX, DEFAULT_NAMES, NAME_MAX, postPhrase } from '../social/feed-names.js';

/** 微博、朋友圈眼下叫什么。 */
export const feedLabel = (data, app) => data.feed?.names?.label(app) ?? appLabel(null, app);
export const postTitle = (data, app, done) => postPhrase(feedLabel(data, app), done);
/** 主屏图标下的字跟着改名。 */
export const namedApp = (data, app) => {
    const name = ['moments', 'weibo'].includes(app.id) ? feedLabel(data, app.id) : app.name;
    return name === app.name ? app : { ...app, name };
};

export function audience(mode, selected, contacts) {
    if (mode === 'all') return 'all';
    const available = new Set(contacts.map(c => c.id));
    const ids = [...new Set(selected)].filter(id => available.has(id));
    if (mode !== 'pick' || !ids.length) throw new Error('请至少选择一位可见的联系人');
    return ids;
}

/** 联系人发的帖子、评论、点赞换成昵称。认出来没认出来的小号、路人、我，一概原样。 */
export function namedPost(post, book) {
    const author = a => {
        if (a.kind !== 'contact') return a;
        const name = book.of(a.name, a.contactId);
        return name === a.name ? a : { ...a, name, ...(a.handle?.replace(/^@/, '') === a.name && { handle: name }) };
    };
    return { ...post, author: author(post.author),
        ...(post.original && { original: { ...post.original, author: author(post.original.author) } }),
        ...(post.comments && { comments: post.comments.map(c => ({ ...c, author: author(c.author) })) }),
        ...(post.likes && { likes: post.likes.map(name => (name === post.mine?.likeName ? name : book.of(name))) }) };
}

export function feedNotice({ op, notifications, result }, contacts) {
    if (op !== 'chat-round' && op !== 'manual') return '';
    const first = notifications?.[0];
    if (first) return `${nameBook(contacts).of(first.name)} ${first.mention ? '提到' : '评论'}了你：${first.text.slice(0, 40)}`;
    if (result?.posts) return `有 ${result.posts} 条新动态`;
    return result?.comments || result?.likes ? '动态有新互动' : '';
}

/** 刷完微博要不要提一句「可以打开联网看真热点」。只提一次。 */
export function realTipDue(data, app) {
    const { feed, share = {} } = data.getSettings();
    return app === 'weibo' && feed.realNews !== 'never' && !share.feedTipSeen
        && !(share.realSearch && share.consent === true) && data.getSearchStatus?.().available === true;
}

export function feedUnread(feed, app) {
    return (app === 'moments' || app === 'weibo') && feed?.unread(app) > 0;
}

const score = p => (p.likeCount || 0) + p.comments.length + (p.reposts || 0);
export const isVerified = a => a.verified ?? (a.kind === 'npc' && /官方|博主|发布$|日报$|新闻$/.test(a.name));
export function buildFeedView(posts, { app, hot = false, author, topic, isFollowed = a => followed(null, a), contacts } = {}) {
    const book = nameBook(contacts);
    const trends = new Map();
    const rows = [];
    for (const raw of posts) {
        const p = namedPost(raw, book);
        if (p.app !== app || (author && authorKey(p.author) !== author)) continue;
        const a = p.author;
        if (app === 'weibo') {
            if (!hot && !author && !isSelf(a) && !isFollowed(a)) continue;
            const tags = new Set([p.topic, ...p.text.match(/#[^#\n]+#/g) ?? []].filter(Boolean));
            for (const tag of tags) trends.set(tag, (trends.get(tag) || 0) + 1 + score(p));
            if (topic && !tags.has(topic)) continue;
        }
        const names = new Map(p.comments.map(c => [c.id, c.author.name]));
        rows.push({ ...p, handle: '@' + (a.handle || a.name).replace(/^@/, ''),
            verified: isVerified(a),
            comments: p.comments.map(c => ({ ...c, replyName: names.get(c.replyTo) })) });
    }
    if (hot) rows.sort((a, b) => score(b) - score(a));
    return { rows, trends: [...trends].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([tag]) => tag) };
}
