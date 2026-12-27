import { pickMessages } from './picker.js';
import { btn, heading, esc } from '../../parts.js';
import { wire } from '../shared.js';
import { fragment, hydrate } from '../plaza/cards.js';
import { destinations } from './destinations.js';

export function editor(page,ctx,draft,selected,close,choose=false) {
    const opts = {selected,maskMe:false,maskThem:false,images:true,comments:true,note:'',anonymous:false,adult:false};
    const choices = [['anonymous','匿名'],['adult','成人向'],['maskMe','我打码'],['maskThem','TA 打码']];
    if (draft.images) choices.push(['images','配图']);
    if (draft.comments) choices.push(['comments','评论']);
    let y=0;
    function show() {
        const flags = choices.map(([k,label])=>'<button class="lv-btn" type="button" aria-pressed="'+opts[k]+'" data-act="toggle:'+k+'">'+label+'</button>').join('');
        page.innerHTML = heading({title:'分享',backAction:'return',right:selected?btn('pick','选消息','lv-topact'):''})+
            '<div class="lv-scroll lv-sc-paper"><div role="img" aria-label="分享预览" class="lv-pz-fragment"></div><canvas hidden></canvas></div>'+
            '<div class="lv-sc-tools"><label class="lv-field"><input name="note" maxlength="280" placeholder="写一句附言…" value="'+esc(opts.note)+'"></label>'+
            '<div class="lv-sc-flags">'+flags+'</div><small role="status"></small><div class="lv-pz-row">'+
            btn('save','存成图片','lv-paperbtn')+btn('copy','复制文字','lv-paperbtn')+btn('plaza','发广场','lv-primary')+'</div></div>';
        const pane=page.querySelector('.lv-scroll');
        const status=page.querySelector('[role=status]');
        function update(redraw=true) {
            const empty=selected && !opts.selected.length;
            if (selected) page.querySelector('[data-act=pick]').textContent='选消息 '+opts.selected.length+'/12';
            const {post,warn,problem}=empty ? {problem:'先选几条消息吧'} : draft.preview(opts);
            status.textContent=problem || (warn?'内容里有你的本名':'');
            for (const b of page.querySelectorAll('.lv-pz-row button')) b.disabled=!!problem;
            if (!redraw) return;
            pane.firstElementChild.innerHTML=post?fragment(post.card,post.type,true,ctx.data):'';
            hydrate(pane,ctx.data.plaza);
            pane.scrollTop=y;
        }
        const pick=()=>pickMessages(ctx.ui,draft,opts,items=>{
            opts.selected=items;
            y=0;
            update();
        });
        const act=(_,b)=>{
            y=pane.scrollTop;
            return destinations({page,ctx,draft,opts,canvas:pane.lastElementChild,show,close},b);
        };
        wire(page,{return:close,pick,save:act,copy:act,plaza:act,toggle:(key,b)=>{
            opts[key]=!opts[key];
            b.setAttribute('aria-pressed',String(opts[key]));
            y=pane.scrollTop;
            update();
        }});
        page.querySelector('[name=note]').oninput=e=>{ opts.note=e.target.value; update(false); };
        update();
        if (selected && choose) { choose=false; pick(); }
    }
    show();
}
