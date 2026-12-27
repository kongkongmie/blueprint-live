import { btn } from '../../parts.js';
import { wire } from '../shared.js';
import { gate } from '../plaza/access.js';
import { view } from '../plaza/view.js';
import { publish } from '../plaza/publish.js';
import { collect } from './images.js';
import { paint } from './canvas.js';

function openPlaza({page,ctx,draft,opts,show,close}) {
    let leave;
    const back = () => { leave?.(); show(); };
    const ui = {...ctx.ui,onRefresh() {},onLeave(fn) { leave=fn; },refresh:back};
    const v = view(page,{...ctx,ui});
    const render = v.paint;
    v.paint = (title,body,go,...rest) => render(title,body,go || back,...rest);
    const active = v.active;
    v.active = () => page.isConnected && active();
    void v.run(() => gate(v,() => publish(v,draft,opts,back,close)));
}

function display(ui,blob) {
    const url = URL.createObjectURL(blob);
    const canCopy = navigator.clipboard?.write && window.ClipboardItem && (ClipboardItem.supports?.('image/png') ?? true);
    ui.sheet('<div class="lv-sc-save"><small>长按或右键图片保存</small>' +
        (canCopy ? btn('copy','复制图片','lv-primary') : '') + '<img alt="分享图片"></div>',{
        ariaLabel:'保存图片',onClose:() => URL.revokeObjectURL(url),
        wire(sheet) {
            sheet.querySelector('img').src = url;
            wire(sheet,{copy:async () => {
                try { await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]); ui.toast('已复制图片'); }
                catch { ui.toast('请长按或右键图片保存'); }
            }});
            const link = document.createElement('a');
            link.href = url;
            link.download = '蓝图Live.png';
            sheet.append(link);
            try { link.click(); } finally { link.remove(); }
        },
    });
}
export function destinations(state) {
    const {ctx:{ui},page,draft,opts,assets,canvas} = state;
    const result = draft.preview(opts);
    const {card} = result.post;
    const text = card.messages?.map(m => m.speaker+'：'+m.text).join('\n')
        ?? (card.author+'：'+card.text+(card.imageDescription?'\n［图片］'+card.imageDescription:''));
    const tip = result.local.comments?.length ? '<small>评论只保留在图片里，不会发到广场。</small>' : '';
    ui.sheet('<div class="lv-sc-dest">'+btn('plaza','蓝图live广场','lv-primary')+tip+
        btn('save','存成图片','lv-paperbtn')+btn('copy','复制文字','lv-paperbtn')+'</div>',{
        ariaLabel:'分享去处',wire:(sheet,close) => wire(sheet,{
            plaza:() => { close(); openPlaza(state); },
            save:async (_,button) => {
                button.disabled = true;
                button.textContent = '正在保存…';
                try {
                    await collect(result.local,assets,page,true);
                    if (!sheet.isConnected || !canvas.isConnected) return;
                    paint(canvas,result,assets);
                    const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
                    if (!blob) throw Error('图片过长，请少选几条');
                    if (sheet.isConnected && canvas.isConnected) display(ui,blob);
                } catch (e) { ui.toast(e.message); }
                finally { button.disabled=false; button.textContent='存成图片'; }
            },
            copy:async () => {
                try { await navigator.clipboard.writeText(text); close(); ui.toast('已复制文字'); }
                catch {
                    ui.sheet('<textarea readonly rows="8" aria-label="请手动复制"></textarea>',{
                        wire(el) { const field=el.querySelector('textarea'); field.value=text; field.select(); },
                    });
                }
            },
        }),
    });
}
