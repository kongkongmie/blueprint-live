import { FEED_KEYWORDS, PRIVATE_KEYWORDS, stripThinking, tokenize } from '../memory/output-protocol.js';
import { unfoldBlocks } from '../memory/reply-blocks.js';

export function splitFeed(raw) {
    const lines = [], visible = [];
    for (const token of tokenize(unfoldBlocks(stripThinking(raw)), 'feed')) {
        if (FEED_KEYWORDS.has(token.keyword)) {
            const item = feedFromToken(token);
            if (item) lines.push(item);
        } else if (!PRIVATE_KEYWORDS.has(token.keyword)) visible.push(token.body);
    }
    return { text: visible.join('\n'), lines };
}

export function parseFeedLine(line) {
    return feedFromToken(tokenize(line, 'feed')[0]);
}

export function feedFromToken(token) {
    if (!token || !FEED_KEYWORDS.has(token.keyword)) return null;
    const { keyword: op, args, body } = token;
    const match = /^(?:(p\d+)\s+)?(?:(c\d+)\s+)?@([^@]{1,40})$/.exec(args);
    if (!match) return null;
    const [, postId, replyTo, name] = match;
    if (op === '开小号' || op === '改名') {
        const [handle, bio = '', ...reason] = body.split(/[｜|]/).map(s => s.trim());
        if (postId || replyTo || !handle) return null;
        return op === '改名' ? { type: 'alt-rename', name, handle } : { type: 'alt-open', name, handle, bio, reason: reason.join('，') };
    }
    if (op === '朋友圈' || op === '微博') {
        if (postId || replyTo) return null;
        const [main, ...pics] = body.split(/[｜|]\s*图\s*[:：]/);
        const images = pics.map(s => s.trim()).filter(Boolean).map(desc => ({ desc }));
        const topic = op === '微博' && /#[^#]{1,60}#$/.exec(main.trim())?.[0];
        const text = (topic ? main.trim().slice(0, -topic.length) : main).trim();
        if (!text && !images.length) return null;
        return { type: 'post', app: op === '微博' ? 'weibo' : 'moments', name, text,
            ...(topic && { topic }), ...(images.length && { images }) };
    }
    if (!postId || (op === '回复') !== !!replyTo) return null;
    if (op === '点赞') return body ? null : { type: 'like', postId, name };
    return body ? { type: 'comment', postId, name, text: body, ...(replyTo && { replyTo }) } : null;
}
