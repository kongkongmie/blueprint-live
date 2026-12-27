// 打电话时先攒着的话：回车只放进「待说」，点发送键才一起发。按通话记在内存里，离开页面再回来还在。
import { btn, esc, icon } from '../parts.js';
import { wire } from './shared.js';

export const MAX_SAY = 20;
const kept = new WeakMap(); // data -> { key, items, draft }

export function sayBox(data, key) {
    let box = kept.get(data);
    if (box?.key !== key) kept.set(data, box = { key, items: [], draft: '' });
    return box;
}

export const sayForm = `<div class="lv-saypending" hidden></div>
    <form class="lv-callsay" hidden><input name="text" aria-label="对着电话说" placeholder="说点什么，回车先攒着" maxlength="500" autocomplete="off" enterkeyhint="enter"><button type="button" class="lv-send" data-act="send" aria-label="说出去" disabled>${icon('send', 20)}</button></form>`;

/**
 * 接上输入框。box() 返回当前通话的待说盒子，busy() 是还在等回话，send(句子) 发出去，失败时抛错，话会放回来。
 * 返回 { paint, handlers, extra }，交给页面的 wire 合并。
 */
export function sayInput(el, { box, busy, send, toast }) {
    const $ = selector => el.querySelector(selector);
    const input = () => $('.lv-callsay').elements.text;
    function paint() {
        const form = $('.lv-callsay'), list = $('.lv-saypending'), now = box();
        const items = form.hidden || !now ? [] : now.items;
        list.hidden = !items.length;
        list.innerHTML = items.length ? items.map((text, i) => btn('unsay:' + i, `<span>${esc(text)}</span>${icon('close', 12)}`, 'lv-sayitem', '撤掉这一句')).join('')
            + '<small>还没说出去，点一下撤掉</small>' : '';
        list.scrollTop = list.scrollHeight;
        if (now && input().value !== now.draft) input().value = now.draft;
        form.querySelector('[data-act=send]').disabled = !now || busy() || !(now.items.length || now.draft.trim());
    }
    function queue() {
        const now = box(), text = input().value.trim();
        if (!now || !text) return;
        if (now.items.length >= MAX_SAY) return toast(`一次最多攒 ${MAX_SAY} 句，先发出去吧`);
        now.items.push(text);
        now.draft = '';
        paint();
    }
    async function flush() {
        const now = box();
        if (!now || busy()) return;
        const text = now.draft.trim(), taken = now.items.splice(0, MAX_SAY);
        if (text && taken.length < MAX_SAY) { taken.push(text); now.draft = ''; }
        if (!taken.length) return;
        paint();
        try { await send(taken); } catch (error) { now.items.unshift(...taken); paint(); throw error; }
    }
    // 输入法选词时的回车不算提交。
    $('.lv-callsay').onkeydown = e => { if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) e.preventDefault(); };
    return {
        paint, flush,
        handlers: { unsay: i => { box()?.items.splice(Number(i), 1); paint(); } },
        extra: {
            input: () => { const now = box(); if (now) { now.draft = input().value; paint(); } },
            submit: queue,
        },
    };
}
