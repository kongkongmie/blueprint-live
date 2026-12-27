import { btn, esc } from '../../parts.js';
import { wire } from '../shared.js';
import { maskedText } from '../plaza/cards.js';

export function pickMessages(ui,draft,opts,change) {
    const indices = draft.entries.map((_,i) => i);
    const chosen = new Set(opts.selected);
    const rows = draft.labels(opts,indices).map(({speaker,text},i) =>
        `<button type="button" class="lv-btn" data-act="choose:${i}" aria-pressed="${chosen.has(i)}"><small>${esc(speaker)}</small><span>${maskedText(text)}</span></button>`);
    ui.sheet('<div class="lv-sc-picker"><header><b>选消息</b><span></span>'+btn('done','完成','lv-topact')+
        '</header><div class="lv-scroll">'+rows.join('')+'</div></div>',{
        ariaLabel:'选消息',
        onClose:() => change([...chosen].sort((a,b) => a-b)),
        wire(el,close) {
            const count = el.querySelector('header span');
            const update = () => { count.textContent = chosen.size+'/12'; };
            wire(el,{
                done:() => close(),
                choose:(index,b) => {
                    const i = Number(index);
                    if (chosen.has(i)) chosen.delete(i);
                    else if (chosen.size < 12) chosen.add(i);
                    else return ui.toast('最多选 12 条');
                    b.setAttribute('aria-pressed',String(chosen.has(i)));
                    update();
                },
            });
            update();
            const list = el.querySelector('.lv-scroll');
            list.scrollTop = list.scrollHeight;
        },
    });
}
