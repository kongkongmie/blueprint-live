// 我的网名：只是手机上显示的名字，存在 phone.user.netName，每段人生和同层各一份。存档和请求里的发言人仍是本名。
import { isKeyword } from '../memory/output-protocol.js';
import { promptLabel } from '../memory/prompts.js';
import { isMarkTitle } from '../memory/reply-blocks.js';

export const NET_LIMIT = 16;
const fold = text => String(text ?? '').normalize('NFKC').toLowerCase().trim();

// 会被当成行首格式、标题或署名的符号都去掉。
export const cleanNet = value => Array.from(String(value ?? '').replace(/[\p{C}\s｜|<>＜＞{}@＠：:「」『』[\]［］【】#＃*＊`]+/gu, ' ').trim()).slice(0, NET_LIMIT).join('').trim();
export const netOf = user => cleanNet(user?.netName);

/** 模型写这个名字时能不能当成我：和联系人的本名、昵称、别名撞上，就算那位联系人；和「表情」这类格式词撞上，就算格式。 */
export function myNet({ user, contacts } = {}) {
    const net = netOf(user), key = fold(net);
    if (!net || isKeyword(net.split(' ')[0]) || isMarkTitle(net)) return '';
    return !Object.values(contacts ?? {}).some(c => [c.name, c.remark, ...(c.aliases ?? [])].some(name => fold(name) === key)) ? net : '';
}

/** 告诉模型两个名字是同一个人；没设或和本名一样就不说。 */
export const netNote = (settings, user, userName) => (netOf(user) && netOf(user) !== userName
    ? promptLabel(settings, 'netName', { name: netOf(user) }) : '');

/** 动态给界面看的样子：我发的、我评论的、我点的赞都换成网名。不改存档。 */
export function netPost(post, net) {
    if (!net) return post;
    const author = a => (a.kind === 'me' ? { ...a, name: net, ...(a.handle && { handle: net }) } : a);
    const { likeName } = post.mine ?? {}, liked = post.mine?.liked && likeName ? post.likes?.indexOf(likeName) ?? -1 : -1;
    return { ...post, author: author(post.author),
        ...(post.original && { original: { ...post.original, author: author(post.original.author) } }),
        ...(post.comments && { comments: post.comments.map(c => ({ ...c, author: author(c.author) })) }),
        ...(liked >= 0 && { likes: post.likes.map((name, i) => (i === liked ? net : name)), mine: { ...post.mine, likeName: net } }) };
}
