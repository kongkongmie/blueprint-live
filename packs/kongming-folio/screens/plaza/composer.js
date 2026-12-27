import { shownName } from '../../../../src/apps/kit.js';
import { esc } from '../../parts.js';
import { row, box, check } from './view.js';
import { byline } from './cards.js';

export function composer(v,post,comments,refresh) {
    const { button, get, ui, api, ctx } = v;
    const people = ctx.data.getContacts().filter(c => !c.isBrain && c.kind !== 'group');
    const forced = post.mine && post.anonymous;
    let reply, text = '', anonymous = forced, index = 0, retry;
    function remember() {
        text = get('comment').value; anonymous = get('anonymous').checked;
        index = Number(get('actor')?.value || 0);
    }
    function restore() {
        get('comment').value = text;
        get('anonymous').checked = anonymous; get('anonymous').disabled = !!forced;
        if (get('actor')) get('actor').value = String(index);
    }
    function target(c) {
        remember(); reply = c; retry = null; refresh();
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
        if (v.active()) refresh(v.top());
    }
    function render() {
        const role = people.length ? '<label class="lv-field">发言角色<select name="actor">' +
            people.map((c,i) => '<option value="' + i + '">' + esc(shownName(c)) + (c.remark ? '（公开署名 ' + esc(c.name) + '）' : '') + '</option>').join('') +
            '</select></label><small>使用你的副 API，写完直接公开发送。</small>' +
            row(retry ? button('重发上一条角色评论',() => send(true,true),'lv-paperbtn') :
                button('让 TA 说一句',() => send(true),'lv-paperbtn')) : '';
        return box((reply ? row('<b>回复 ' + esc(byline(reply)) + '</b>' + button('取消回复',() => target(null))) : '') +
            '<label class="lv-field">写评论<textarea name="comment" rows="2" maxlength="800"></textarea></label>' +
            row(check('anonymous','匿名') + button('发送',() => send(false),'lv-primary')) + role);
    }
    return { render, remember, restore, reply:c => button('回复',() => target(c)) };
}
