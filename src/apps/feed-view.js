// 动态的阅读视图。不修改快照，不把整个联系人档案带进帖子。
import { authorKey, followed, isSelf } from '../social/feed-follow.js';
export { authorKey, isSelf } from '../social/feed-follow.js';

export function audience(mode, selected, contacts) {
    if (mode === 'all') return 'all';
    const available = new Set(contacts.map(c => c.id));
    const ids = [...new Set(selected)].filter(id => available.has(id));
    if (mode !== 'pick' || !ids.length) throw new Error('请至少选择一位可见的联系人');
    return ids;
}

export function feedNotice({ op, notifications, result }) {
    if (op !== 'chat-round' && op !== 'manual') return '';
    const first = notifications?.[0];
    if (first) return `${first.name} 评论了你：${first.text.slice(0, 40)}`;
    if (result?.posts) return `有 ${result.posts} 条新动态`;
    return result?.comments || result?.likes ? '动态有新互动' : '';
}

export function feedUnread(feed, app) {
    return (app === 'moments' || app === 'weibo') && feed?.unread(app) > 0;
}

const score = p => (p.likeCount || 0) + p.comments.length + (p.reposts || 0);
export const isVerified = a => a.verified ?? (a.kind === 'npc' && /官方|博主|发布$|日报$|新闻$/.test(a.name));
export function buildFeedView(posts, { app, hot = false, author, topic, isFollowed = a => followed(null, a) } = {}) {
    const trends = new Map();
    const rows = [];
    for (const p of posts) {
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
