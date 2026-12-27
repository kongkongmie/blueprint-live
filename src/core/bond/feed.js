import { bondReason } from './state.js';

export const authorContact = author => author?.contactId ?? (author?.kind === 'alt' ? author.key : null);

export function bondFeedVisible(thread, app, at, hidden = false) {
    if (!bondReason(thread?.bond, { channel: app, hidden })) return true;
    return app === 'moments' && Number.isFinite(thread.bondSince) && at < thread.bondSince;
}

export function visibleBondPost(threads, post, { hidden = false, viewers = [], exclude } = {}) {
    const see = (author, at) => !exclude?.has(authorContact(author)) && bondFeedVisible(threads?.[authorContact(author)], post.app, at, hidden)
        && viewers.every(id => bondFeedVisible(threads?.[id], post.app, at, hidden));
    if (!see(post.author, post.at) || (post.original && !see(post.original.author, post.at))) return null;
    const seen = new Set();
    const comments = post.comments.filter(c => {
        if ((c.replyTo && !seen.has(c.replyTo)) || !see(c.author, c.at)) return false;
        seen.add(c.id);
        return true;
    });
    return { ...post, comments };
}
