import { pickMessages } from './picker.js';
import { btn, heading } from '../../parts.js';
import { wire } from '../shared.js';
import { paint, readyFont } from './canvas.js';
import { collect } from './images.js';
import { destinations } from './destinations.js';

const key = 'bp-live-share-masks';
function settings() {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}
export function editor(page,ctx,draft,selected,close) {
    const {ui} = ctx;
    const saved = settings();
    const opts = { selected,maskMe:saved.maskMe !== false,maskThem:saved.maskThem !== false,images:true,comments:true };
    const assets = new Map();
    const choices = [['maskMe','我的名字'],['maskThem','TA 的名字']];
    if (draft.images) choices.push(['images','配图']);
    if (draft.comments) choices.push(['comments','评论']);
    let y = 0;
    function show() {
        const flags = choices.map(([k,label],i) => (i===2 ? '</div><div class="lv-sc-flags"><b>带上</b>' : '') +
            `<button class="lv-btn" type="button" aria-pressed="${opts[k]}" data-act="toggle:${k}">${label}</button>`).join('');
        page.innerHTML = heading({title:'分享',backAction:'return',right:btn('next','确定','lv-topact')})
            + '<div class="lv-scroll lv-sc-paper"><canvas role="img" aria-label="分享预览"></canvas></div>'
            + '<div class="lv-sc-tools"><div class="lv-sc-flags"><b>打码</b>'+flags+'</div>'
            + (selected ? '<div class="lv-sc-select"><button type="button" class="lv-btn" data-act="pick"></button><span role="status" hidden>已移除 <button type="button" class="lv-btn" data-act="undo">撤销</button></span></div>' : '')+'</div>';
        const pane = page.querySelector('.lv-scroll');
        const canvas = pane.firstElementChild;
        const picker = page.querySelector('[data-act=pick]');
        const undo = page.querySelector('[role=status]');
        let removed;
        let revision = 0;
        const next = page.querySelector('[data-act=next]');
        let hits = [];
        canvas.onclick = event => {
            const point = event.offsetY * canvas.height / (2*canvas.clientHeight);
            const n = hits.findIndex(h => point>=h.top && point<h.bottom);
            if (n>=0) {
                const i = [...opts.selected].sort((a,b) => a-b)[n];
                y = pane.scrollTop;
                removed = i;
                opts.selected = opts.selected.filter(j => j!==i);
                undo.hidden = false;
                update();
            }
        };
        async function update() {
            const current = ++revision;
            if (picker) picker.textContent = '选消息 '+opts.selected.length+'/12';
            next.disabled = true;
            hits = [];
            canvas.hidden = true;
            if (picker && !opts.selected.length) return;
            const result = draft.preview(opts);
            await Promise.all([readyFont(canvas,result),collect(result.local,assets,page,false)]);
            if (!canvas.isConnected || revision !== current) return;
            try {
                hits = paint(canvas,result,assets);
                canvas.hidden = false;
                next.disabled = false;
                pane.scrollTop = y;
            } catch (e) { ui.toast(e.message); }
        }
        wire(page,{
            return:close,
            toggle:(k,b) => {
                opts[k] = !opts[k];
                b.setAttribute('aria-pressed',String(opts[k]));
                try { localStorage.setItem(key,JSON.stringify({maskMe:opts.maskMe,maskThem:opts.maskThem})); } catch {}
                y = pane.scrollTop;
                update();
            },
            pick:() => pickMessages(ui,draft,opts,items => {
                if (!canvas.isConnected) return;
                undo.hidden = true;
                opts.selected = items;
                y = pane.scrollTop;
                update();
            }),
            undo:() => {
                if (undo.hidden) return;
                undo.hidden = true;
                opts.selected.push(removed);
                update();
            },
            next:() => {
                y = pane.scrollTop;
                destinations({page,ctx,draft,opts,assets,canvas,show,close});
            },
        });
        update();
    }
    show();
}
