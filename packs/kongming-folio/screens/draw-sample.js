// 空明手札 · 画师串样图：列表里的小图和点开的大图。图文件没了就连位置一起收掉。
import { chatImageSrc } from '../../../src/apps/kit.js';
import { btn, esc } from '../parts.js';
import { showError, wire } from './shared.js';

export function styleThumb(style) {
    const src = chatImageSrc(style.sample);
    return src ? btn('sample:' + style.id, `<img loading="lazy" alt="" src="${esc(src)}">`, 'lv-stylepic', `看「${style.name}」的样图`) : '';
}

export function dropBrokenThumbs(el) {
    for (const img of el.querySelectorAll('.lv-stylepic img')) img.addEventListener('error', () => img.parentElement.remove(), { once: true });
}

export function openSample(ctx, style, done) {
    ctx.ui.sheet(`<h2>${esc(style.name)}</h2><img class="lv-drawbig" alt="${esc(style.name)}的样图" src="${esc(chatImageSrc(style.sample))}">
        <div class="lv-sheetactions">${btn('unsample', '去掉样图', 'lv-link')}${btn('close', '关上', 'lv-link')}</div>`, {
        ariaLabel: '样图', wire: (el, close) => wire(el, {
            unsample: async () => {
                try { await ctx.data.draw.styles.clearSample(style.id); close(); done(); }
                catch (error) { showError(ctx, error); }
            },
        }),
    });
}
