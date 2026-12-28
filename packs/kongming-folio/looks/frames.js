// 头像框的画法。画布 100×100 对着头像外扩 17% 的方块，圆头像的边在半径 37.3 处；框只占边上那一圈，不挡脸。
const TAU = Math.PI * 2;
const n = v => +v.toFixed(1);
const at = (a, r, x = 50, y = 50) => [x + Math.cos(a) * r, y + Math.sin(a) * r];
const pt = p => p.map(n).join(' ');
/** 一圈闭合的柔线：radius(角度) 决定粗细起伏。 */
function ring(radius, steps = 28) {
    const p = Array.from({ length: steps }, (_, i) => at(i / steps * TAU, radius(i / steps * TAU)));
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return 'M' + pt(mid(p.at(-1), p[0])) + p.map((q, i) => `Q${pt(q)} ${pt(mid(q, p[(i + 1) % steps]))}`).join('') + 'Z';
}
const arc = (r, from, to) => { const a = from / 360 * TAU, b = to / 360 * TAU; return `M${pt(at(a, r))}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${pt(at(b, r))}`; };
const hole = r => `M${n(50 - r)} 50a${r} ${r} 0 1 0 ${n(2 * r)} 0a${r} ${r} 0 1 0-${n(2 * r)} 0Z`;

/** 一片银杏叶：叶柄落在 (x,y)，朝 deg 方向张开。 */
const leaf = (x, y, deg, s = 1) => `<g transform="translate(${n(x)} ${n(y)}) rotate(${deg}) scale(${s})"><path class="f" d="M0 0Q-3-5-10.5-8.5Q-8.5-15-1.4-15.6L0-10.5 1.4-15.6Q8.5-15 10.5-8.5 3-5 0 0Z"/><path class="v" d="M0 0-4.6-11.5M0 0 4.6-11.5"/></g>`;
function ginkgo() {
    // 枝条贴着左下弯半圈，叶子轮流朝里外探
    const on = (deg, r = 42) => at(deg / 360 * TAU, r);
    const leaves = [[196, -62, .92], [168, -118, .8], [146, -100, 1], [120, -172, .82], [97, -150, .95], [70, 140, .72]];
    return `<path class="s" d="${arc(42, 52, 204)}"/>` + leaves.map(([deg, turn, s]) => leaf(...on(deg), turn, s)).join('');
}

function dial() {
    // 蓝图上的量角圈：一圈细线，外面三十六格刻度，逢三一长
    const ticks = Array.from({ length: 36 }, (_, i) => i).map(i => `M${pt(at(i / 36 * TAU, 42.6))}L${pt(at(i / 36 * TAU, i % 3 ? 45 : 49.4))}`).join('');
    return `<path d="${hole(40.4)}"/><path class="t" d="${ticks}"/>`;
}

function stamp() {
    // 方票四边打孔：每边 9 个半圆齿
    const lo = 4.5, hi = 95.5, count = 9, step = (hi - lo) / count, r = n(step * .3), gap = (step - 2 * r) / 2;
    const side = (dx, dy) => Array.from({ length: count }, () => `l${n(dx * gap)} ${n(dy * gap)}a${r} ${r} 0 0 0 ${n(dx * 2 * r)} ${n(dy * 2 * r)}l${n(dx * gap)} ${n(dy * gap)}`).join('');
    const edge = `M${lo} ${lo}${side(1, 0)}${side(0, 1)}${side(-1, 0)}${side(0, -1)}Z`;
    return `<path class="p" fill-rule="evenodd" d="${edge}M14 14V86H86V14Z"/>`;
}

function wax() {
    const lumps = a => 46.6 + 1.7 * Math.sin(3 * a + .7) + 1.2 * Math.sin(5 * a + 2.1) + .8 * Math.sin(8 * a);
    return `<path class="w" fill-rule="evenodd" d="${ring(lumps)}${hole(37)}"/><path class="d" d="${hole(38.4)}"/><path class="h" d="${arc(43, 196, 262)}${arc(43, 272, 280)}"/>`;
}

function cord() {
    // 两股绞在一起：一圈粗线上斜压着短纹，右下打个活结
    const twist = Array.from({ length: 34 }, (_, i) => i / 34 * TAU).map(a => `M${pt(at(a, 39.6))}L${pt(at(a + .13, 44.6))}`).join('');
    const [x, y] = at(.25 * Math.PI, 42.2);
    return `<path class="c" d="${hole(42.1)}"/><path class="k" d="${twist}"/><g transform="translate(${n(x)} ${n(y)}) rotate(-45)">`
        + '<path class="b" d="M0 0C-5-11-17-10-15-3S-5 3 0 0C5-11 17-10 15-3S5 3 0 0M0 0Q-3 7-9 11M0 0Q3 8 8 12"/><path class="o" d="M-3-2.6h6v5.2h-6Z"/></g>';
}

function tide() {
    // 杯底留下的水痕：一侧厚一侧薄，干透后外沿最深
    const outer = a => 45.4 + .9 * Math.sin(2 * a + 1) + .6 * Math.sin(5 * a);
    const inner = a => outer(a) - 4.6 - 3.2 * Math.sin(a - .4);
    return `<path class="m" fill-rule="evenodd" d="${ring(outer)}${ring(inner)}"/><path class="e" d="${ring(outer)}"/><path class="t" d="${arc(39.5, 20, 118)}"/>`
        + '<circle class="r" cx="91" cy="13" r="4.4"/><circle class="r" cx="82" cy="5.2" r="1.9"/>';
}

function corners() {
    // 相册里的四枚相角
    const one = '<path class="p" d="M3 3H31L3 31Z"/><path class="t" d="M8 8H20.5L8 20.5Z"/>';
    return [0, 90, 180, 270].map(deg => `<g transform="rotate(${deg} 50 50)">${one}</g>`).join('');
}

export const FRAMES = [
    { id: 'ginkgo', name: '银杏枝', art: ginkgo() }, { id: 'dial', name: '刻度', art: dial() },
    { id: 'stamp', name: '邮票', art: stamp() }, { id: 'wax', name: '火漆', art: wax() },
    { id: 'cord', name: '绳结', art: cord() }, { id: 'tide', name: '水渍', art: tide() }, { id: 'corners', name: '相角', art: corners() },
];
const known = new Map(FRAMES.map(f => [f.id, f]));

export const frameArt = id => known.has(id) ? `<i class="lv-frame" data-frame="${id}"><svg viewBox="0 0 100 100" fill="none" aria-hidden="true">${known.get(id).art}</svg></i>` : '';

/** 给画好的头像（portrait 或包着它的按钮）戴上框。没选框就原样还回去。 */
export function framed(html, id) {
    const art = frameArt(id), end = html.lastIndexOf('</span>');
    return art && end >= 0 ? html.slice(0, end) + art + html.slice(end) : html;
}

/** 别处画好的头像补一枚框，不用改那一页的写法。 */
export function wearFrame(face, id) {
    const art = frameArt(id);
    if (art && face?.insertAdjacentHTML && !face.querySelector('.lv-frame')) face.insertAdjacentHTML('beforeend', art);
}
