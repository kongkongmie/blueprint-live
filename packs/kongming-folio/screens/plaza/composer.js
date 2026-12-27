import { shownName } from '../../../../src/apps/kit.js';
import { esc } from '../../parts.js';
import { row, check } from './view.js';
import { byline } from './cards.js';

export function composer(v,post,comments,refresh) {
    const { button, get, ui, api, ctx } = v;
    const people = ctx.data.getContacts().filter(c => !c.isBrain && c.kind !== 'group');
    const forced = post.mine && post.anonymous;
    let reply, text = '', anonymous = forced, index = 0, retry;
    function remember() {
        text = get('comment').value; anonymous = get('anonymous').checked;
    }
    function restore() {
        get('comment').value = text;
        get('anonymous').checked = anonymous; get('anonymous').disabled = !!forced;
    }
    function target(c) {
        remember(); reply = c; retry = null; refresh(v.top());
        get('comment').focus();
    }
    async function send(asActor, again = false) {
        remember();
        const submit = again ? retry : api.compose(post,comments.items,{
            text, anonymous, replyTo:reply?.id, contactId:asActor ? people[index].id : null,
        });
        const end = ui.busy(asActor ? '正在写评论…' : '正在发送…');
        try {
            await submit();
        } catch (e) {
            if (v.active() && e.retryComment) { retry = e.retryComment; refresh(v.top()); }
            throw e;
        } finally { end(); }
        if (!v.active()) return;
        if (!asActor) text = '';
        reply = retry = null; post.comments++; ui.toast('评论已发送');
        refresh(v.top());
        const first = await api.comments(post.id);
        Object.assign(comments,first);
        post.preview=first.items.slice(0,2);
        if (v.active()) refresh(v.top());
    }
    function render() {
        const role = people.length ? button(retry?'重发角色评论':'让 TA 说一句',()=>{
            if (retry) return send(true,true);
            ui.sheet('<h2>让谁来说？</h2><p>用副 API 写好后直接发出。</p>'+people.map((c,i)=>
                '<button type="button" class="lv-btn lv-paperbtn lv-pz-reason" data-index="'+i+'">'+esc(shownName(c))+
                (c.remark?'（署名 '+esc(c.name)+'）':'')+'</button>').join(''),{
                ariaLabel:'选择角色',wire(sheet,close) {
                    for (const b of sheet.querySelectorAll('[data-index]')) b.onclick=()=>{
                        index=Number(b.dataset.index); close(); void v.run(()=>send(true));
                    };
                },
            });
        }) : '';
        return '<footer class="lv-pz-compose">'+(reply?row('<b>回复 '+esc(byline(reply))+'</b>'+button('取消回复',()=>target(null))):'')+
            '<label class="lv-field"><textarea aria-label="写评论" placeholder="写评论…" name="comment" rows="1" maxlength="800"></textarea></label>'+
            row(check('anonymous','匿名')+role+button('发送',()=>send(false),'lv-primary'))+'</footer>';
    }
    return { render, remember, restore, reply:c => button('回复',() => target(c)) };
}
