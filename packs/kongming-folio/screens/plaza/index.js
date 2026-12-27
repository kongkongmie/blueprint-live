import { composer } from './composer.js';
import { publish } from './publish.js';
import { esc } from '../../parts.js';
import { account, gate } from './access.js';
import { box, row, stamp, view } from './view.js';
import { cardView, commentView, types } from './cards.js';
import { controls, owner } from './moderation.js';

export function plaza(el, ctx) {
    const v = view(el,ctx);
    void v.run(() => gate(v, ({ me, inbox }) => {
        Object.assign(v, { me, inbox });
        const [,type,key] = (ctx.ui.route.path || '').split('/');
        if (key) return publish(v,type,decodeURIComponent(key),() => browse(v));
        return browse(v);
    }));
}

async function browse(v) {
    const { api, button, paint, reset, inbox } = v;
    let filter = '', page, y = 0;
    async function load(key) {
        const result = await api.posts(key);
        filter = key; page = result; y = 0; show();
    }
    function show() {
        reset();
        const back = () => show();
        const top = button('回复' + (api.state().unread ? ' ' + api.state().unread : ''), replies,'lv-topact') +
            button('我的',() => account(v,v.me,back),'lv-topact') +
            (v.me.owner === true ? button('站长',() => owner(v,back),'lv-topact') : '');
        const tabs = [...types].map(([key,title]) => button(title, () => load(key),key === filter ? 'lv-selected' : '')).join('');
        const cards = page.items.map(p => {
            const open = () => detail(v,p.id,back,page);
            const full = v.htmlButton(cardView(p,true),open,'lv-pz-open');
            return box(full + row(button((p.liked ? '已赞 ' : '赞 ') + Number(p.likes),async () => {
                await like(api,p); y = v.top(); show();
            }) + button('评论 ' + Number(p.comments),open)));
        });
        paint('蓝图广场', '<nav class="lv-pz-tabs">' + tabs + '</nav>' + (cards.join('') || box('这里还没有帖子')),null,top,y);
        v.paginate(page.cursor && (async () => {
            const next = await api.posts(filter,page.cursor);
            page.items.push(...next.items); page.cursor = next.cursor;
        }), () => { y = v.top(); show(); });
        v.el.lastElementChild.addEventListener('scroll', e => { y = e.target.scrollTop; });
    }
    function replies() {
        reset();
        paint('未读回复',inbox.items.map(item => box(row('<small>' + stamp(item.time) + '</small>' +
            button('查看回复（可能含成人内容）',() => detail(v,item.post,replies,page))))).join('') || box('没有未读回复'),show);
        v.paginate(inbox.cursor && (async () => {
            const more = await api.inbox(inbox.cursor); inbox.items.push(...more.items); inbox.cursor = more.cursor;
        }),replies);
    }
    await load('');
}

async function like(api,p) {
    await api.like(p.id,!p.liked);
    p.liked = !p.liked; p.likes += p.liked ? 1 : -1;
}

async function detail(v,id,back,list) {
    const { api, paint, button, reset, inbox } = v;
    const post = await api.post(id);
    if (!v.active()) return;
    let comments = await api.comments(id);
    const ids = inbox.items.filter(i => i.post === id).map(i => i.id);
    while (ids.length && v.active()) {
        const batch = ids.splice(0,20);
        await api.read(batch); inbox.items = inbox.items.filter(i => !batch.includes(i.id));
    }
    const editor = composer(v,post,comments,show);
    function show(y = 0) {
        reset();
        const item = list.items.find(i => i.id === id);
        if (item) Object.assign(item,{ liked: post.liked, likes: post.likes, comments: post.comments });
        const tools = controls(v,'post',post,() => {
            list.items = list.items.filter(i => i.id !== id); back();
        });
        const head = box(cardView(post) + row(button((post.liked ? '已赞 ' : '赞 ') + Number(post.likes),async () => {
            await like(api,post); editor.remember(); show(v.top());
        }) + tools));
        const rows = comments.items.map(c => {
            const to = comments.items.find(i => i.id === c.replyTo);
            return box(commentView(c,to) + row(editor.reply(c) + controls(v,'comment',c,() => {
                    editor.remember();
                    comments.items = comments.items.filter(i => i.id !== c.id); post.comments--; show(v.top());
                })));
        });
        paint('帖子详情',head + '<h3>评论 · ' + Number(post.comments) + '</h3>' + editor.render() + rows.join(''),back,'',y);
        if (v.active()) editor.restore();
        v.paginate(comments.cursor && (async () => {
            const next = await api.comments(id,comments.cursor);
            comments.items.push(...next.items); comments.cursor = next.cursor;
        }),() => { editor.remember(); show(v.top()); });
    }
    show();
}
