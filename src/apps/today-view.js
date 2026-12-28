// 主屏「今天」：眼下最值得点开的几件事，按要紧程度排。纯逻辑，无 DOM。
import { feedLabel, namedPost, postTitle } from './feed-view.js';
import { nameBook, shownName } from '../core/names.js';
import { STATUS_TEXT } from './chat-controller.js';

const postText = post => post.text || post.images?.[0]?.desc || post.original?.text || '';

/** 每行：{ key, go, title, note, contactId?, icon? }。最多 max 行，至少一行。 */
export function buildToday(data, { max = 3, anniversaries = [], inLife = false } = {}) {
    const rows = [];
    const all = data.getContacts(), people = all.filter(c => c.kind !== 'group' && !c.isBrain);
    const add = row => rows.push(row);

    for (const c of all) {
        const count = c.isBrain ? 0 : data.getUnread(c.id);
        if (!count) continue;
        const last = data.getMessages(c.id).findLast(m => m.from !== 'me' && m.text);
        add({ key: 'unread', go: 'chat/' + c.id, title: `${shownName(c)}发来 ${count} 条消息`, note: last?.text ?? '', contactId: c.id });
    }
    if (inLife && data.mail?.unread?.()) add({ key: 'mail', go: 'mail', title: '有信到了，还没拆', note: '去信箱看看', icon: 'envelope' });
    if (inLife && data.diary?.unread?.()) add({ key: 'diary', go: 'diary', title: '日记还回来了', note: 'TA 写了新的一页', icon: 'book' });

    const agreement = data.getAgreements(null, 'active').find(a => data.getContact(a.withContactId));
    if (agreement) add({ key: 'agreement', go: 'chat/' + agreement.withContactId, title: agreement.text,
        note: [`和${shownName(data.getContact(agreement.withContactId))}的约定`, agreement.whenText, agreement.whereText].filter(Boolean).join(' · '), icon: 'pin' });

    if (data.feed) {
        for (const app of ['weibo', 'moments']) {
            if (!data.feed.unread(app)) continue;
            const posts = data.feed.list(app).map(p => namedPost(p, nameBook(all))).filter(p => p.author.kind !== 'me' && !p.author.mine);
            // 没认出来的小号只在「热门」里翻得到，在这里提一句，不说破是谁。
            const alt = app === 'weibo' && posts.find(p => p.author.kind === 'alt' && !p.author.discovered);
            const post = posts.find(p => p.author.kind === 'contact') ?? alt ?? posts[0];
            if (!post) continue;
            const title = post === alt ? `${feedLabel(data, app)}热门里有个眼熟的陌生人` : `${post.author.name}${postTitle(data, app, '了')}`;
            add({ key: app, go: app, title, note: postText(post), icon: app, ...(post.author.kind === 'contact' && { contactId: post.author.contactId }) });
        }
    }
    const near = anniversaries.find(a => a.daysLeft <= 7);
    if (near) add({ key: 'anniversary', go: 'settings/time', title: near.title, note: near.label, icon: 'heart' });

    const first = people.find(c => data.isContactInCurrentChat?.(c.id)) ?? people[0];
    if (first && !rows.some(row => row.go === 'chat/' + first.id)) {
        add({ key: 'now', go: 'chat/' + first.id, title: shownName(first), note: first.doing || '去聊两句吧', contactId: first.id, state: STATUS_TEXT[first.presence] ?? '在线' });
    }
    if (!rows.length) add({ key: 'empty', go: 'contacts', title: '通讯录还空着', note: inLife ? '新建一位手机好友' : '加一位正文里认识的朋友', icon: 'contacts' });
    return rows.slice(0, max);
}
