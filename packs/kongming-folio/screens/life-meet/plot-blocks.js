import { esc } from '../../parts.js';
import { isPlotBlock, resolveNovelBlocks } from '../../../../src/apps/kit.js';

export function plotTitle(part) {
    if (part.tag !== '成就表') return part.title;
    const { count } = part.plot ?? resolveNovelBlocks([part])[0].plot;
    return `新的目标 · ${count} 项`;
}

function goal(item) {
    const { name, emoji, condition, level, total, value, kind } = item;
    const meta = [kind === 'egg' ? '彩蛋' : level, total && (value == null ? `需 ${total} 次` : `${value} / ${total}`)].filter(Boolean);
    return `<li><div class="lv-plot-line"><strong>${emoji ? esc(emoji) + ' ' : ''}${esc(name)}</strong>${meta.length ? `<small>${esc(meta.join(' · '))}</small>` : ''}</div>${condition ? `<p>${esc(condition)}</p>` : ''}</li>`;
}

function dateLabel(date, short) {
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(date ?? '');
    if (!iso) return date ?? '';
    return `${short ? '' : iso[1] + '年'}${Number(iso[2])}月${Number(iso[3])}日`;
}

function dates(items) {
    return items.filter(item => item.kind !== 'removed').map(({ kind, date, text }) => {
        if (kind === 'today') return `<p class="lv-plot-today">${esc(['今天', dateLabel(date, true), text].filter(Boolean).join(' · '))}</p>`;
        const caption = [kind === 'promise' ? '约定' : '大事', dateLabel(date, kind !== 'promise')].filter(Boolean).join(' · ');
        return `<p><strong>${esc(caption)}</strong>${text ? '　' + esc(text) : ''}</p>`;
    }).join('');
}

export function plotBlock(part) {
    if (!isPlotBlock(part.tag)) return null;
    const plot = part.plot ?? resolveNovelBlocks([part])[0].plot;
    if (part.tag === '时间线') return `<div class="lv-plot">${dates(plot)}</div>`;
    const table = part.tag === '成就表';
    const items = table ? plot.entries : plot;
    const hidden = table && plot.hidden ? `<p>隐藏成就 · ${plot.hidden} 项</p>` : '';
    return `<div class="lv-plot">${items.length ? `<ul>${items.map(goal).join('')}</ul>` : ''}${hidden}</div>`;
}
