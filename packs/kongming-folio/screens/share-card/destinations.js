import { btn } from '../../parts.js';
import { wire } from '../shared.js';
import { gate } from '../plaza/access.js';
import { view } from '../plaza/view.js';
import { publish } from '../plaza/publish.js';
import { collect } from './images.js';
import { exportData } from '../plaza/cards.js';
import { paint, readyFont } from './canvas.js';

function openPlaza({page,ctx,draft,opts,show,close}) {
    let leave;
    const back = () => { leave?.(); show(); };
    const ui = {...ctx.ui,onRefresh() {},onLeave(fn) { leave=fn; },refresh:back};
    const v = view(page,{...ctx,ui});
    const render = v.paint;
    v.paint = (title,body,go,...rest) => render(title,body,go || back,...rest);
    const active = v.active;
    v.active = () => page.isConnected && active();
    void v.run(() => gate(v,() => publish(v,draft,opts,back,()=>{ leave?.(); close(); })));
}

export async function toPng(canvas) {
    const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
    if (!blob) throw Error('图片太大，没能存下来');
    return blob;
}

export function saveImage(ui,blob,{filename = '蓝图Live.png',download = true} = {}) {
    const url = URL.createObjectURL(blob);
    const canCopy = navigator.clipboard?.write && window.ClipboardItem && (ClipboardItem.supports?.('image/png') ?? true);
    const sheet = ui.sheet('<div class="lv-sc-save"><small>长按或右键图片保存</small>' +
        (canCopy ? btn('copy','复制图片','lv-primary') : '') +
        (!download ? btn('download','下载图片','lv-paperbtn') : '') + '<img alt="分享图片"></div>',{
        ariaLabel:'保存图片',onClose:() => URL.revokeObjectURL(url),
        wire(sheet) {
            sheet.querySelector('img').src = url;
            const save = () => {
                const link = sheet.ownerDocument.createElement('a');
                link.href = url;
                link.download = filename;
                sheet.append(link);
                try { link.click(); } finally { link.remove(); }
            };
            wire(sheet,{download:save,copy:async () => {
                try { await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]); ui.toast('已复制图片'); }
                catch { ui.toast('请长按或右键图片保存'); }
            }});
            if (download) save();
        },
    });
    if (!sheet) URL.revokeObjectURL(url);
}
export async function destinations(state,b) {
    const {ctx:{ui},page,draft,opts,canvas}=state;
    if (b.dataset.act==='plaza') return openPlaza(state);
    const result=exportData(draft.preview(opts),state.ctx.data);
    const {local,post:{card}}=result;
    b.disabled=true;
    try {
        if (b.dataset.act==='save') {
            const assets=new Map();
            await Promise.all([readyFont(canvas,result),collect(local,assets,page,true)]);
            if (!canvas.isConnected) return;
            paint(canvas,result,assets);
            const blob=await toPng(canvas);
            if (canvas.isConnected) saveImage(ui,blob);
            return;
        }
        const text=local.rows?.map((a,i)=>a.speaker+'：'+[a.quote,a.title,card.messages[i].text].filter(Boolean).join(' ')).join('\n')
            ?? [card.author.name+'：'+card.text,...local.comments].join('\n');
        try { await navigator.clipboard.writeText(text); ui.toast('已复制文字'); }
        catch {
            ui.sheet('<textarea readonly rows="8" aria-label="请手动复制"></textarea>',{
                wire(el) { const field=el.querySelector('textarea'); field.value=text; field.select(); },
            });
        }
    } catch (e) { ui.toast(e.message); }
    finally { b.disabled=false; }
}
