import { esc } from '../../parts.js';
import { box, check, row } from './view.js';
import { fragment, maskedText } from './cards.js';

export function publish(v,draft,opts,back,done) {
    const {ui,button,paint,reset,el,get} = v;
    reset();
    const read = () => ({...opts,note:get('note').value,anonymous:get('anonymous').checked,
        adult:get('adult').checked,avatar:get('avatar').value});
    const send = async (options,confirmed = false) => {
        if (draft.preview(options).warn && !confirmed)
            return v.confirm('内容里有你告诉主脑的本名，仍要公开吗？',() => send(options,true),'仍然分享');
        await draft.publish(options,confirmed);
        if (v.active()) { ui.toast('已分享到蓝图live广场'); done(); }
    };
    const {post} = draft.preview(opts);
    paint('蓝图live广场', '<div class="lv-pz-fragment">'+fragment(post.card,post.type)+'</div>'+
        (opts.comments && draft.comments ? '<small>评论只保留在图片里。</small>' : '')+
        box('<label class="lv-field">附言<textarea name="note" rows="2" maxlength="280"></textarea></label>'+
        row(check('anonymous','匿名')+check('adult','成人向'))+
        '<label class="lv-field">广场头像<select name="avatar"><option value="">不带头像</option><option value="ginkgo">银杏</option><option value="moon">月亮</option><option value="paper">书页</option></select></label>')+
        '<div data-warning></div>'+button('确认分享',() => send(read()),'lv-primary lv-pz-wide'),back);
    const update = () => {
        get('avatar').disabled=get('anonymous').checked;
        if (get('avatar').disabled) get('avatar').value='';
        const {post,warn,problem} = draft.preview(read());
        el.querySelector('[data-warning]').innerHTML =
            (post.note !== get('note').value.trim() ? '<p>附言将显示为「'+maskedText(post.note)+'」</p>' : '')+
            (warn ? '<p class="lv-warning">内容中有你告诉主脑的本名。</p>' : '')+
            (problem ? '<p class="lv-warning">'+esc(problem)+'</p>' : '');
        el.querySelector('.lv-pz-wide').disabled=!!problem;
    };
    el.lastElementChild.oninput=update;
    update();
}
