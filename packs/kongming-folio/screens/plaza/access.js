import { copyLink } from '../../../../src/ui/outside-link.js';
import { esc, go, icon } from '../../parts.js';
import { box, check, field, row, stamp } from './view.js';
export function plazaSettings({ ctx: { data: { plaza }, ui }, el }) {
    return { pages: { plaza: { title: '蓝图live广场', note: '服务地址与绑定页', html() {
        const { url, connect } = plaza.state();
        return box(field('广场服务地址','plazaUrl',url) + field('蓝乐园绑定页（可留空）','connect',connect) +
            '<p class="lv-note">平时不用改，地址留空就用官方广场。短码会交给这里填的服务，别填不认识的地址。</p>' +
            '<button type="button" class="lv-btn lv-primary" data-act="save-plaza">保存地址</button>');
    } } }, handlers: { 'save-plaza': () => {
        try {
            plaza.configure(el.querySelector('[name=plazaUrl]').value, el.querySelector('[name=connect]').value);
            ui.toast('地址已保存');
            if (ui.previous === 'plaza') ui.navigate('plaza'); // 从广场过来改的才送回广场
        } catch (e) { ui.toast(e.message); }
    } } };
}
export function gate(v, enter) {
    const { ctx, api, paint, reset, button, get } = v;
    const { connect, agreed, bound } = api.state();
    reset();
    const settings = go('settings/plaza','设置地址','lv-link');
    if (!ctx.isEnabled()) return paint('蓝图live广场', box('蓝图 Live 已关闭。' + go('settings','去开启','lv-link')));
    if (!agreed) {
        paint('蓝图live广场', `<div class="lv-pz-intro">${icon('plaza',30)}<h2>进入广场前</h2></div>` + box(
            check('sharing','头像、表情和图片也会一起发到广场。我分享的内容，其他成员都能看到，删除前可能已被截图。匿名只对其他成员隐藏身份，站长仍能查到我是谁。') +
            check('adult','我已成年，知道这里有成人内容。我不发布真人隐私和任何涉及未成年人的色情内容。') +
            button('同意并继续', () => { api.agree(get('sharing').checked,get('adult').checked); return gate(v,enter); },'lv-primary lv-pz-wide')) + settings);
        const next = v.el.querySelector('.lv-pz-wide'); next.disabled = true;
        for (const key of ['sharing','adult']) get(key).onchange = () => { next.disabled = !(get('sharing').checked && get('adult').checked); };
        return;
    }
    if (!bound) {
        paint('绑定 Discord', box(`<h2>领取短码</h2><p>用 Discord 登录蓝乐园。确认是喵喵电波的成年成员后，把短码填回这里，五分钟内有效。</p>
        <div class="lv-options"><a class="lv-btn lv-paperbtn" href="${esc(connect)}" target="_blank" rel="noopener noreferrer" data-outside="own">去绑定</a>` +
        button('复制链接', () => copyLink(v.el,connect,v.el.querySelector('.lv-outstatus')),'lv-paperbtn') +
        `</div><p class="lv-outurl">${esc(connect)}</p><p class="lv-note lv-outstatus" role="status"></p>` + field('短码','code','',8) +
        button('完成绑定', async () => { await api.bind(get('code').value); if (v.active()) return gate(v,enter); },'lv-primary lv-pz-wide')) + settings);
        // 套壳酒馆不开外部浏览器，点了没反应时给一句话。
        const open = v.el.querySelector('a[data-outside]');
        if (open) open.onclick = () => v.ui.toast('没弹出来就复制链接');
        return;
    }
    paint('蓝图live广场', box('正在打开广场…'));
    return api.open().then(result => v.active() && ((result.me.named ?? api.state().named) === false ? profile(v,result.me,()=>gate(v,enter),true) : enter(result))).catch(e => {
        if (!v.active()) return;
        if (!api.state().bound || !api.state().agreed) { v.ui.toast(e.message); return gate(v,enter); }
        paint('蓝图live广场', box(`<p>${esc(e.message)}</p>` + button('重试', () => gate(v,enter),'lv-paperbtn')) + settings);
    });
}
export async function account(v, me, back) {
    const { api, ui, paint, button, confirm, get, reset } = v;
    const keys = await api.keys(); reset();
    paint('我的广场',button('修改昵称和头像',()=>profile(v,me,()=>account(v,me,back)),'lv-paperbtn') + box('<h3>广场钥匙</h3>' + keys.items.map(k => row(`<b>${k.current ? '本机' : '其他设备'}</b><small>${stamp(k.expires)} 到期</small>` +
        button('作废', () => confirm('作废这把钥匙？该设备需要重新绑定。', async () => {
            await api.revoke(k.id); if (v.active()) return k.current ? ui.refresh() : account(v,me,back);
        })))).join('')) + row(go('settings/plaza','地址设置','lv-link') + button('离开广场', () => confirm('离开后会删除你发过的所有内容和全部钥匙，无法恢复。', async () => {
            await api.leave(); if (v.active()) ui.refresh();
        },'删除并离开'),'lv-paperbtn')),back);
}

function profile(v,me,back,first=false) {
    const {api,ctx,button,paint,get,el}=v;
    const self=ctx.data.getUserProfile?.() || {};
    let avatar=first ? self.avatar || null : undefined;
    function preview() {
        const img=el.querySelector('.lv-pz-portrait img');
        img.hidden=!avatar;
        if (avatar) img.src=avatar;
        else img.removeAttribute('src');
    }
    v.reset();
    paint(first?'第一次来广场':'广场名片','<div class="lv-pz-portrait"><img alt="头像" hidden><h2>怎么称呼你？</h2></div>'+
        field('广场昵称','nickname',first?self.name || '':me.nickname,32)+
        '<input type="file" name="portrait" hidden accept="image/png,image/jpeg,image/webp,image/gif">'+
        row(button('选头像',()=>get('portrait').click())+button('用手机头像',()=>{avatar=self.avatar || null; preview();})+
        button('不带头像',()=>{avatar=null; preview();}))+
        button(first?'去逛逛':'保存',async()=>{
            const nickname=get('nickname').value.trim();
            if (!nickname || [...nickname].length>16) return v.ui.toast('昵称请填 1 到 16 个字');
            await api.profile({nickname,avatar});
            if (v.active()) { Object.assign(me,api.state().profile,{nickname}); return back(); }
        },'lv-primary lv-pz-wide'),first?null:back);
    preview();
    if (avatar===undefined && me.avatar) {
        const img=el.querySelector('.lv-pz-portrait img');
        api.image(me.avatar).then(url=>{ if (avatar===undefined && img.isConnected) {img.src=url; img.hidden=false;} }).catch(()=>{});
    }
    get('portrait').onchange=e=>{
        const file=e.target.files[0];
        if (!file) return;
        const reader=new FileReader();
        reader.onload=()=>{ if (get('portrait')===e.target) {avatar=reader.result; preview();} };
        reader.readAsDataURL(file);
    };
}
