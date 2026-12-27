import { esc } from '../../parts.js';
import { fragment } from './cards.js';

export function publish(v,draft,opts,back,done) {
    const {ui,button,paint,reset,el}=v;
    reset();
    const {post,warn,problem}=draft.preview(opts);
    async function send(confirmed=false) {
        if (warn && !confirmed) return v.confirm('内容里有你的本名，仍要公开吗？',()=>send(true),'仍然分享');
        const submit=el.querySelector('.lv-pz-wide');
        submit.disabled=true;
        submit.textContent='上传中…';
        try {
            await draft.publish(opts,confirmed,(n,total)=>{
                const count=n?.total ?? total;
                submit.textContent=typeof n==='string' ? n : '上传中 '+(n?.done ?? n?.current ?? n)+(count?' / '+count:'');
            });
            if (v.active()) { ui.toast('已分享到蓝图live广场'); done(); }
        } catch (e) {
            submit.disabled=false;
            submit.textContent='重新发布';
            throw e;
        }
    }
    paint('确认发布','<b>'+esc(opts.anonymous?'匿名':v.api.state().profile?.nickname)+(opts.adult?' · 成人向':'')+'</b><p>'+esc(post.note)+'</p>'+
        '<div class="lv-pz-fragment">'+fragment(post.card,post.type,true,v.ctx.data)+'</div>'+
        (problem?esc(problem):button('确认分享',()=>send(),'lv-primary lv-pz-wide')),back);
}
