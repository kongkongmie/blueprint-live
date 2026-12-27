import { composer } from './composer.js';
import { esc } from '../../parts.js';
import { account, gate } from './access.js';
import { row, stamp, view } from './view.js';
import { cardView, commentView, types, face, byline } from './cards.js';
import { controls, owner } from './moderation.js';

export function plaza(el, ctx) {
    const v = view(el,ctx);
    void v.run(() => gate(v, ({ me, inbox }) => {
        Object.assign(v, { me, inbox });
        return browse(v);
    }));
}

function author(v,p,back) {
    const a=p.author;
    const label=a && !p.anonymous ? v.htmlButton(face({...a,avatar:p.roleAvatar || a.avatar})+'<b>'+esc(byline(p))+'</b>',
        ()=>browse(v,a.handle,back),'lv-pz-person') : '<b>'+esc(byline(p))+'</b>';
    return row(label+'<small>'+stamp(p.time)+'</small><strong>'+(types.get(p.type) || '')+'</strong>');
}
function reaction(v,p,mirror) {
    const label=()=>(p.liked?'已赞 ':'赞 ')+Number(p.likes);
    return v.button(label(),async b=>{
        await v.api.like(p.id,!p.liked);
        p.liked=!p.liked;
        p.likes+=p.liked?1:-1;
        const names=p.likedBy || [];
        p.likedBy=p.liked?[v.me.nickname,...names].slice(0,3):names.filter((n,i)=>i!==names.indexOf(v.me.nickname));
        if (mirror) Object.assign(mirror,{liked:p.liked,likes:p.likes,likedBy:p.likedBy});
        b.textContent=label();
        b.setAttribute('aria-pressed',String(p.liked));
        const who=b.closest('article').querySelector('[data-likers]');
        if (who) who.textContent=likers(p);
    },'lv-link lv-pz-like');
}
const likers=p=>p.likedBy?.length?'♡ '+p.likedBy.join('、'):'';
const story=html=>'<article class="lv-pz-story">'+html+'</article>';
async function browse(v,handle,exit) {
    const { api, button, paint, reset, inbox } = v;
    const member=handle ? await api.member(handle) : null;
    if (!v.active()) return;
    function query(key) {
        const options=handle ? {author:handle} : {};
        if (key==='mine') options.mine=true;
        else if (key) options.type=key;
        return options;
    }
    let filter = '', page, y = 0;
    async function load(key) {
        const result = await api.posts(query(key));
        if (!v.active()) return;
        filter = key; page = result; y = 0; show();
    }
    function show() {
        reset();
        const back = () => show();
        const top = member ? '' : button('回复' + (api.state().unread ? ' ' + api.state().unread : ''), replies,'lv-topact') +
            button('我的',() => account(v,v.me,back),'lv-topact') +
            (v.me.owner === true ? button('站长',() => owner(v,back),'lv-topact') : '');
        const tabs = [...types].filter(([key])=>!member || key!=='mine').map(([key,title]) => button(title, () => load(key),key === filter ? 'lv-selected' : '')).join('');
        const cards = page.items.map(p => {
            const open = () => detail(v,p.id,back,page);
            const full = v.htmlButton(cardView(p,true,' ',v.ctx.data),open,'lv-pz-open');
            const preview=p.adult?'':(p.preview || []).slice(-2).map(c=>{
                const name=c.author?.handle && !c.anonymous
                    ? button(byline(c),()=>browse(v,c.author.handle,back),'lv-pz-inline')
                    : '<b>'+esc(byline(c))+'</b>';
                return '<div>'+name+' '+esc(c.text)+'</div>';
            }).join('');
            return story(author(v,p,back)+full+row(reaction(v,p)+button('评论 '+Number(p.comments),open))+
                '<small data-likers>'+esc(likers(p))+'</small>'+preview);
        });
        const intro=member?'<div class="lv-pz-intro">'+face(member)+'<div><b>'+esc(member.nickname)+'</b><br><small>'+
            Number(member.posts)+' 条动态 · 收到 '+Number(member.likes)+' 个赞</small></div></div>':'';
        paint(member?'广场主页':'蓝图live广场',intro+'<nav class="lv-pz-tabs">'+tabs+'</nav>'+
            (cards.join('') || '<p class="lv-pz-empty">这里还没有动态</p>'),exit,top,y);
        v.paginate(page.cursor && (async () => {
            const next = await api.posts(query(filter),page.cursor);
            page.items.push(...next.items); page.cursor = next.cursor;
        }), () => { y = v.top(); show(); });
        v.el.lastElementChild.addEventListener('scroll', e => { y = e.target.scrollTop; });
    }
    function replies() {
        reset();
        paint('未读回复',inbox.items.map(item=>story(author(v,item,replies)+
            button(item.kind==='like'?'赞了你的动态':item.text || '查看回复',()=>detail(v,item.post,replies,page),'lv-pz-open'))).join('') || '<p class="lv-pz-empty">暂时没有新消息</p>',show);
        v.paginate(inbox.cursor && (async () => {
            const more = await api.inbox(inbox.cursor); inbox.items.push(...more.items); inbox.cursor = more.cursor;
        }),replies);
    }
    try { await load(''); } catch (e) {
        reset(); paint('广场','<div class="lv-pz-empty">'+esc(e.message)+button('再试一次',()=>browse(v,handle,exit))+'</div>',exit);
    }
}

async function detail(v,id,back,list) {
    const { api, paint, button, reset, inbox } = v;
    const post = await api.post(id);
    if (!v.active()) return;
    const comments = await api.comments(id);
    if (!v.active()) return;
    const ids = inbox.items.filter(i => i.post === id).map(i => i.id);
    while (ids.length && v.active()) {
        const batch = ids.splice(0,20);
        await api.read(batch); inbox.items = inbox.items.filter(i => !batch.includes(i.id));
    }
    if (!v.active()) return;
    const editor = composer(v,post,comments,show);
    function show(y = 0) {
        reset();
        const item = list.items.find(i => i.id === id);
        if (item) Object.assign(item,{ liked: post.liked, likes: post.likes, comments: post.comments, ...(post.preview ? {preview:post.preview} : {}) });
        const tools = controls(v,'post',post,() => {
            list.items = list.items.filter(i => i.id !== id); back();
        });
        const resume=()=>show(y);

        const head=story(cardView(post,false,author(v,post,resume),v.ctx.data)+row(reaction(v,post,item)+tools)+
            '<small data-likers>'+esc(likers(post))+'</small>');
        const rows = comments.items.map(c => {
            const to = comments.items.find(i => i.id === c.replyTo);
            return story(commentView(c,to,author(v,c,resume)) + row(editor.reply(c) + controls(v,'comment',c,() => {
                    editor.remember();
                    comments.items = comments.items.filter(i => i.id !== c.id); post.comments--; show(v.top());
                })));
        });
        paint('帖子详情',head + '<h3>评论 · ' + Number(post.comments) + '</h3>' + rows.join('') + editor.render(),back,'',y);
        if (v.active()) editor.restore();
        v.el.querySelector('.lv-pz').addEventListener('click',e=>{if(e.target.closest('.lv-pz-person')) {editor.remember();y=v.top();}},true);
        v.paginate(comments.cursor && (async () => {
            const next = await api.comments(id,comments.cursor);
            comments.items.push(...next.items); comments.cursor = next.cursor;
        }),() => { editor.remember(); show(v.top()); });
    }
    show();
}
