import { btn, esc, icon } from '../../parts.js';

// 再绘同一路由时，已发送或取消的帖子不能重新夹入。
export function createFeedAttachment({ el, data, ui, route, id }, clearedPosts) {
    let attachment;
    const postId = !clearedPosts.has(route) && /\/feed\/(p\d+)$/.exec(route.path)?.[1];
    let post = postId && data.feed.list().find(p => p.id === postId && p.author.contactId === id);
    function clearPost() {
        post = null;
        clearedPosts.add(route);
        attachment?.replaceChildren();
    }
    // 沿用聊天控制器的引用、重试、草稿清理；只给下一句文字附上帖子。
    let attaching = false;
    const attach = send => async (thread, payload) => {
        if (!post || !payload.text?.trim()) return send(thread, payload);
        if (attaching) throw new Error('正在附上这条动态，请稍候');
        attaching = true;
        try {
            const result = await send(thread, { ...payload, feedPostId: post.id });
            clearPost();
            return result;
        } finally { attaching = false; }
    };
    const chatData = post ? { ...data, queueDraft: attach(data.queueDraft), commitDrafts: attach(data.commitDrafts) } : data;

    function mount() {
        attachment = el.querySelector('[data-region=feed-post]');
        if (post) {
            const summary = post.text || post.images?.[0]?.desc || post.original?.text || '转发微博';
            attachment.innerHTML = `<div class="lv-feed-attachment">${icon('envelope', 19)}<div><b>${post.app === 'weibo' ? '微博' : '朋友圈'} · ${esc(post.author.name)}</b><p>${esc(summary)}</p></div>${btn('clear-post', icon('close', 16), 'lv-iconbtn', '取消带帖')}</div>`;
            ui.onLeave(data.feed.onChange(e => { if (e.op === 'switch') clearPost(); }));
        }
    }

    return { chatData, clearPost, mount };
}
