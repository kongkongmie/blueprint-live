// 微博、朋友圈在这部手机里叫什么、里面都是什么人。存在 feed.apps 里，和关注名单一样：人生各一份，正文按聊天。
// 应用叫什么一律从这里取，别处不写死。模型写的行首词仍是默认名，写成改过的名字也认。
import { isKeyword } from '../memory/output-protocol.js';
import { isMarkTitle } from '../memory/reply-blocks.js';
import { LiveError } from '../core/errors.js';

export const DEFAULT_NAMES = { moments: '朋友圈', weibo: '微博' };
export const NAME_MAX = 8;
export const ABOUT_MAX = 80;

const cut = (text, size) => Array.from(text).slice(0, size).join('').trim();
// 用户写的字当资料用：换行、括号、井号这些会被当成标题、指令块或行首格式的都去掉。
const plain = text => String(text ?? '').replace(/[\p{C}\p{Zl}\p{Zp}[\]［］【】{}<>＜＞#＃*`~|｜]+/gu, ' ').replace(/\s+/g, ' ').trim();
export const cleanName = text => cut(plain(text).replace(/[@＠:：「」『』“”"_/\\]+/g, '').replace(/^[-+•·>.\s]+/, ''), NAME_MAX);
export const cleanAbout = text => cut(plain(text).replace(/^[-+•·\s]+/, ''), ABOUT_MAX).replace(/[。.\s]+$/, '');

/** { name, about, label }：name、about 没改过是空的，label 是眼下该显示的名字。 */
export function appInfo(feed, app) {
    const raw = feed?.apps?.[app], name = cleanName(raw?.name);
    return { name, about: cleanAbout(raw?.about), label: name || DEFAULT_NAMES[app] };
}
export const appLabel = (feed, app) => appInfo(feed, app === 'moments' ? 'moments' : 'weibo').label;

/** 「发微博」；改过名的说「在暗网发帖」，「发暗网」读不通。 */
export const postPhrase = (label, done = '') => (Object.values(DEFAULT_NAMES).includes(label) ? `发${done}${label}` : `在${label}发${done}帖`);

const same = (a, b) => a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase();
const escapeRe = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 名字里不许有标点和空格（英文名除外），「暗网 @老王 你看：……」这种聊天里的话就不会被当成动态。
const AUTHOR = String.raw`@[^\s@:：，。！？、,!?「」[\]［］【】]{1,40}(?: [A-Za-z][\w.'-]*){0,3}(?:\s*[（(]\s*小号\s*[)）])?`;

/** 模型把「微博 @名字：」写成「暗网 @名字：」时换回默认的行首词，后面照常解析。没改过名的原样返回。 */
export function restoreAppNames(raw, feed) {
    let text = String(raw ?? '');
    for (const [app, word] of Object.entries(DEFAULT_NAMES)) {
        const { name } = appInfo(feed, app);
        if (!name || isKeyword(name) || isMarkTitle(name)) continue;
        const line = new RegExp(String.raw`^([ \t]*(?:(?:[-+*•·]|\d+[.)、])[ \t]+)?(?:\*\*|__|\x60)?[[［【]?[ \t]*)「?${escapeRe(name)}」?([ \t]*[\]］】]?(?:\*\*|__|\x60)?[ \t]*)(?=${AUTHOR}[ \t]*(?:[\]］】]|(?:\*\*|__|\x60)?[ \t]*[:：]))`, 'gimu');
        text = text.replace(line, (_, head, gap) => head + word + (gap || ' '));
    }
    return text;
}

export function createAppNames({ store, bus, current, unread }) {
    const feed = () => (store.getChatId() == null ? null : store.getChatState().feed);
    return {
        get: app => appInfo(feed(), app),
        label: app => appLabel(feed(), app),
        /** 两样都空就是恢复默认。 */
        async set(app, { name = '', about = '' } = {}) {
            if (!Object.hasOwn(DEFAULT_NAMES, app)) throw new LiveError('rejected', '未知动态类型');
            const chatId = current();
            const next = { name: cleanName(name), about: cleanAbout(about) };
            if (String(name).trim() && !next.name) throw new LiveError('rejected', '名字里要有字');
            if (same(next.name, DEFAULT_NAMES[app])) next.name = '';
            const other = app === 'weibo' ? 'moments' : 'weibo';
            if (next.name && [DEFAULT_NAMES[other], appLabel(feed(), other)].some(label => same(label, next.name))) {
                throw new LiveError('rejected', '另一个应用已经叫这个名字了');
            }
            await store.mutateChat(chat => {
                const apps = { ...chat.feed.apps };
                if (next.name || next.about) apps[app] = next; else delete apps[app];
                if (Object.keys(apps).length) chat.feed.apps = apps; else delete chat.feed.apps;
            }, chatId);
            bus.emit('feed:changed', { op: 'names', chatId, unread: unread(), notifications: [] });
        },
    };
}
