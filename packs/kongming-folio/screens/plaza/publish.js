import { esc } from '../../parts.js';
import { box, check, field, row } from './view.js';
import { cardView } from './cards.js';

export function publish(v, type, id, done) {
    const { api, ui, button, paint, reset, el, get } = v;
    const draft = api.draft(type,id);
    const entries = draft.entries;
    const back = () => ui.navigate(type === 'chat' ? 'chat/' + id : type);
    const selected = new Set(entries?.map((_,i) => i).slice(-4));
    let options = { alias: '我', note: '', anonymous:false, adult:false, avatar:'' };
    function pick() {
        reset();
        const lines = entries.map((m,i) => check('m' + i,'<b>' + esc(m.speaker) + '</b><p>' + esc(m.text) + '</p>')).join('');
        paint('选择聊天',box(lines),back,button('预览',preview,'lv-topact'));
        const count = el.querySelector('.lv-topact');
        const update = () => { count.textContent = '预览 ' + selected.size + '/12'; count.disabled = !selected.size; };
        entries.forEach((_,i) => {
            const input = get('m'+i);
            input.checked = selected.has(i);
            input.onchange = () => {
                if (!input.checked) selected.delete(i);
                else if (selected.size === 12) { input.checked = false; ui.toast('最多选 12 条'); }
                else selected.add(i);
                update();
            };
        });
        update(); el.lastElementChild.scrollTop = el.lastElementChild.scrollHeight;
    }
    function preview() {
        reset();
        const send = async confirmed => {
            const frozen = options;
            if (draft.preview(frozen).warn && !confirmed) return v.confirm('内容里有你告诉主脑的本名，仍要公开吗？', () => send(true),'仍然分享');
            await draft.publish(frozen,confirmed);
            if (v.active()) { ui.toast('已分享到广场'); await done(); }
        };
        paint('分享到广场',box(field('故事里我的名字改为','alias',options.alias,40) +
            '<label class="lv-field">附言<textarea name="note" rows="2" maxlength="280">' + esc(options.note) + '</textarea></label>' +
            row(check('anonymous','匿名') + check('adult','成人向')) +
            '<label class="lv-field">广场头像<select name="avatar"><option value="">不带头像</option><option value="ginkgo">银杏</option><option value="moon">月亮</option><option value="paper">书页</option></select></label>') +
            '<div data-preview></div>' + button('确认分享',() => send(false),'lv-primary lv-pz-wide'),entries ? pick : back);
        get('anonymous').checked = options.anonymous; get('adult').checked = options.adult;
        get('avatar').value = options.avatar;
        const update = () => {
            const anonymous = get('anonymous').checked;
            get('avatar').disabled = anonymous;
            if (anonymous) get('avatar').value = '';
            options = { selected:[...selected], alias:get('alias').value, note:get('note').value,
                anonymous, adult:get('adult').checked, avatar:get('avatar').value };
            const { post, warn, problem } = draft.preview(options);
            el.querySelector('[data-preview]').innerHTML = box(cardView({ ...post,author:v.me.nickname }) +
                (post.adult ? '<small>成人向 · 列表中会遮盖</small>' : '')) +
                (warn ? '<p class="lv-warning">内容中有你告诉主脑的本名。</p>' : '') +
                (problem ? '<p class="lv-warning">' + esc(problem) + '</p>' : '');
            el.querySelector('.lv-pz-wide').disabled = !!problem;
        };
        el.lastElementChild.oninput = update; update();
    }
    if (entries) pick(); else preview();
}
