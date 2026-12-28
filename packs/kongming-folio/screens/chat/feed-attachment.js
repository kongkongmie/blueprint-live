import { feedLabel } from '../../../../src/apps/feed-view.js';
import { shownName } from '../../../../src/apps/kit.js';
import { btn, esc, icon } from '../../parts.js';

// 夹在下一句话里的卡片：一条动态（/feed/p1），或从 TA 手机里截的一条（/peek/r3）。
// 再绘同一路由时，已发送或取消的不能重新夹入。
export function createFeedAttachment({ el, data, ui, route, id }, clearedPosts) {
    let attachment;
    const postId = !clearedPosts.has(route) && /\/feed\/(p\d+)$/.exec(route.path)?.[1];
    const ref = !clearedPosts.has(route) && /\/peek\/(r\d+|draft|remark)$/.exec(route.path)?.[1];
    const clip = ref && data.peek?.card(id, ref);
    let post = clip ? { clip } : postId && data.feed.list().find(p => p.id === postId && p.author.contactId === id);
    function clearPost() {
        post = null;
        clearedPosts.add(route);
        attachment?.replaceChildren();
    }
    // 沿用聊天控制器的引用、重试、草稿清理；只给下一句文字附上帖子。
    let attaching = false;
    const attach = send => async (thread, payload) => {
        if (!post || !payload.text?.trim()) return send(thread, payload);
        if (attaching) throw new Error('正在附上，请稍候');
        attaching = true;
        try {
            const result = await send(thread, { ...payload, ...(post.clip ? { peekRef: post.clip.ref } : { feedPostId: post.id }) });
            clearPost();
            return result;
        } finally { attaching = false; }
    };
    const chatData = post ? { ...data, queueDraft: attach(data.queueDraft), commitDrafts: attach(data.commitDrafts) } : data;

    function mount() {
        attachment = el.querySelector('[data-region=feed-post]');
        if (post) {
            const summary = post.clip?.text || post.text || post.images?.[0]?.desc || post.original?.text || '转发了一条';
            attachment.innerHTML = `<div class="lv-feed-attachment">${icon(post.clip ? 'phone' : 'envelope', 19)}<div><b>${post.clip ? esc(post.clip.label) : `${esc(feedLabel(data, post.app))} · ${esc(post.author.kind === 'contact' ? shownName(data.getContact(id)) || post.author.name : post.author.name)}`}</b><p>${esc(summary)}</p></div>${btn('clear-post', icon('close', 16), 'lv-iconbtn', '不带这张')}</div>`;
            ui.onLeave(data.feed.onChange(e => { if (e.op === 'switch') clearPost(); }));
        }
    }

    return { chatData, clearPost, mount };
}
