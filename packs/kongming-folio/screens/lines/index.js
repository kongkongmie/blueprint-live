// 空明手札 · 接口：要自己填的地址和 key 都在这一页，三段各一个文件。
import { heading } from '../../parts.js';
import { wire } from '../shared.js';
import { chatLines } from './chat.js';
import { drawLines } from './draw.js';
import { visionLines } from './vision.js';

export function linesScreen(el, ctx, focus = '') {
    const { data, ui } = ctx;
    let keys = null, gone = false;
    ui.onLeave?.(() => { gone = true; });
    function paint() {
        if (gone) return;
        const top = el.querySelector('.lv-folio')?.scrollTop ?? 0;
        const env = { repaint: reload, keys };
        const parts = [chatLines(ctx, env), visionLines(ctx, env), drawLines(ctx, env)];
        el.innerHTML = `${heading({ back: 'settings', title: '接口', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll lv-settings">${parts.map(part => part.html).join('')}</div>`;
        el.querySelector('.lv-folio').scrollTop = top;
        wire(el, Object.assign({}, ...parts.map(part => part.handlers)));
    }
    const jump = () => {
        const target = focus && el.querySelector(`[data-lines="${focus}"]`);
        const box = el.querySelector('.lv-folio');
        if (target) box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top;
    };
    function load() {
        if (!data.draw?.available || !ctx.isEnabled()) return;
        void data.draw.key.list().catch(() => false).then(list => {
            const first = keys === null;
            keys = list;
            paint();
            if (first) jump();
        });
    }
    function reload() { paint(); load(); }
    ui.onRefresh?.(() => { if (ui.canShowSheet()) reload(); });
    paint();
    jump();
    load();
}
