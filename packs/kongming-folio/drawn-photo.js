// 空明手札 · 一张照片：画好了就放真图，没画就放失焦的底图，角上一枚小签说画到哪了。
// 聊天、动态、明信片共用。draw 是内核的 data.draw；点图走 photo:… 这个动作，见 screens/draw.js。
import { btn, esc } from './parts.js';
import { icon } from './icons.js';
import { fakePhoto, photoNote } from './fake-photo.js';

const PHASES = { waiting: '排队中', writing: '正在想画面', drawing: '正在画' };
export const photoAct = (desc, contactId = '', place = 'chat') => 'photo:' + [place, contactId, desc].map(part => encodeURIComponent(part ?? '')).join(':');

export function drawnPhoto(draw, { desc = '', cls = '', contactId = '', place = 'chat' } = {}) {
    const now = draw?.available && desc ? draw.of(desc) : null, act = photoAct(desc, contactId, place);
    const busy = now && PHASES[now.phase];
    const tag = busy ? `<span class="lv-drawtag" role="status">${esc(now.message || busy)}</span>`
        : now?.on && now.phase === 'failed' ? btn(act, icon('refresh', 13) + '没画成', 'lv-drawtag', '没画成，看看原因') : '';
    if (now?.src) return `<figure class="lv-drawn ${cls}">${btn(act, `<img loading="lazy" src="${esc(now.src)}" alt="${esc(desc)}">`, 'lv-drawnimg', '看大图')}${tag}${photoNote(desc)}</figure>`;
    const start = now?.on && !tag ? btn(act, icon('pen', 13) + '画出来', 'lv-drawtag', '把这张照片画出来') : tag;
    return start ? fakePhoto({ desc, cls }).replace('</svg>', '</svg>' + start) : fakePhoto({ desc, cls });
}
