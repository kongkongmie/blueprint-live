// 空明手札 · 共同经历：聊天里的胶囊、个人主页的回看列表、手机内正文阅读页。
import { btn, esc } from '../parts.js';
import { wire } from './shared.js';

const LOST = '这段剧情已不在当前路径';
const rangeText = e => e.start.floor === e.end.floor ? `第 ${e.start.floor} 楼` : `第 ${e.start.floor}–${e.end.floor} 楼`;

export const experienceCapsule = (e, key) => `<div class="lv-exp">${btn('experience:' + key,
    `<span>${esc(rangeText(e))} · ${esc(e.title)}</span>`, 'lv-expcap', `共同经历 ${rangeText(e)} ${e.title}`)}</div>`;

/**
 * 胶囊按楼层插进消息之间：放在这段经历之后的第一条消息前。同一空档只留最近一段，其余在个人主页回看。
 * 返回 Map(消息项下标 -> 经历下标)，下标等于 items.length 表示放末尾。
 */
export function placeExperiences(items, list) {
    const slots = new Map();
    list.forEach((e, key) => {
        if (e.lost) return;
        let at = items.findIndex(it => it.type === 'msg' && !(it.msg.floorIndex <= e.end.floor));
        if (at < 0) at = items.length;
        if (items[at - 1]?.type === 'sep' && at < items.length) at--;
        slots.set(at, key);
    });
    return slots;
}

export function experienceSection(list) {
    if (!list.length) return '';
    const rows = list.map((e, key) => e.lost
        ? `<div class="lv-explost"><b>${esc(e.title)}</b><small>${LOST}</small></div>`
        : btn('experience:' + key, `<b>${esc(e.title)}</b><small>${esc([rangeText(e), ...e.notes.filter(n => n !== e.title)].join(' · '))}</small>`, 'lv-exprow')).reverse();
    return `<section class="lv-explist" aria-label="共同经历"><div class="lv-rule"><h3>共同经历</h3></div>${rows.join('')}</section>`;
}

/** 先选看开头还是结尾，再读正文。back 负责回到打开它的地方。 */
export function openExperience({ data, ui }, e, { back, backLabel = '返回聊天' } = {}) {
    const single = e.start.floor === e.end.floor;
    const leave = back ?? (() => ui.closeSheet());
    const choose = () => ui.sheet(`<h2>${esc(e.title)}</h2><p class="lv-note">${esc(rangeText(e))}</p>`
        + e.notes.map(n => `<p class="lv-expnote">${esc(n)}</p>`).join('')
        + `<div class="lv-sheetactions">${btn('leave', backLabel, 'lv-paperbtn')}`
        + (single ? btn('read:start', '看这一楼', 'lv-primary') : btn('read:start', '看开头', 'lv-paperbtn') + btn('read:end', '看结尾', 'lv-primary'))
        + '</div>', { ariaLabel: '共同经历', wire: s => wire(s, { leave, read }) });
    const read = which => {
        const page = data.experiences.read(e[which].anchor);
        if (!page.ok) {
            ui.sheet(`<h2>${esc(e.title)}</h2><p class="lv-note" role="status">${LOST}</p><div class="lv-sheetactions">${btn('leave', backLabel, 'lv-primary')}</div>`,
                { ariaLabel: LOST, wire: s => wire(s, { leave }) });
            return;
        }
        const note = page.summary ? `<p class="lv-note" role="status">读不到这一楼的正文，以下是本层摘要。</p>` : '';
        ui.sheet(`<h2>第 ${page.floor} 楼${page.summary ? ' · 摘要' : ''}</h2>${note}<div class="lv-expbody">${esc(page.text || '本楼也没有可显示的摘要。')}</div>`
            + `<div class="lv-sheetactions">${btn('leave', backLabel, 'lv-paperbtn')}`
            + (single ? '' : btn('read:' + (which === 'start' ? 'end' : 'start'), which === 'start' ? '看结尾' : '看开头', 'lv-paperbtn'))
            + '</div>', { ariaLabel: `第 ${page.floor} 楼${page.summary ? '摘要' : '正文'}`, wire: s => wire(s, { leave, read }) });
    };
    choose();
}
