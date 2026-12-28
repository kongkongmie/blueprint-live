// 空明手札 · 主屏默认怎么摆，以及 App 之外的快捷入口和小组件的名字。布局本身由内核收拾（src/ui/home-layout.js）。
import { cleanItem, cleanLayout } from '../../src/ui/home-layout.js';

export const DOCKED = ['list', 'diy']; // 底栏已有的不在页面里重复

const app = ref => ({ id: 'app-' + ref, kind: 'app', ref });
const act = ref => ({ id: 'act-' + ref, kind: 'act', ref });
/** 后来才有的卡：旧布局自动补一次，拿下来就不再补。 */
const NEWCOMERS = [{ id: 'read', kind: 'read' }, { id: 'heart', kind: 'heart' }];
export const DEFAULT_LAYOUT = {
    pages: [
        [{ id: 'today', kind: 'today' }, ...NEWCOMERS, app('my-info'), app('fruit-time'), app('moments'), app('weibo'), app('settings')],
        [{ id: 'calendar', kind: 'calendar' }, { id: 'days', kind: 'days' }, { id: 'weather', kind: 'weather' }, app('contacts'), act('peek'), app('mail'), app('diary'), act('meet'), app('schedule'), app('weather'), app('feats'), app('plaza')],
    ],
    off: [],
    offered: NEWCOMERS.map(item => item.kind),
};

/** 快捷入口：不是 App，点了直接办事。life = 只在自己的手机里有。 */
export const SHORTCUTS = {
    peek: { name: '查手机', icon: 'phone' },
    meet: { name: '线下模式', icon: 'meet', life: true },
    brain: { name: '主脑', icon: 'pen' },
    morning: { name: '今天的一页', icon: 'sun' },
};

export const WIDGETS = {
    today: ['今天', '谁发来消息、约定快到了、谁发了动态'],
    read: ['每日一读', '主脑每天挑一则新闻或小知识，每天请求一次模型'],
    heart: ['TA 的心声', '每天随机一位联系人没说出口的话，每天请求一次模型'],
    now: ['TA 此刻', 'TA 在做什么，点开就聊'],
    weather: ['天气', '你和 TA 两边的天气'],
    calendar: ['月历', '这个月，今天圈出来'],
    days: ['倒数日', '自己写一个日子，或跟着最近的纪念日'],
    note: ['便签', '随手写几句'],
    pick: ['帮我选', '写几个选项，点一下替你挑'],
};
export const DECOR = {
    photo: ['照片', '从相册挑一张贴上来'],
    sticker: ['贴图', '透明底的小图最好看'],
    words: ['一行字', '一句想天天看见的话'],
    gap: ['空格', '占住位置，把图标往后推'],
};
export const kindName = kind => (WIDGETS[kind] ?? DECOR[kind])?.[0] ?? '小组件';

// 未保存布局或恰好等于完整出厂摆法才自动排；自定义位置、尺寸、内容、隐藏项绝不覆盖。
const calendar = [{ id: 'calendar', kind: 'calendar' }, { id: 'days', kind: 'days' }, { id: 'weather', kind: 'weather' }];
const today = { id: 'today', kind: 'today' };
const second = [act('peek'), act('meet'), app('mail'), app('diary'), app('weather'), app('schedule'), app('feats')];
// 从旧版本发布的原始摆法（含实际安装用户仍在用的最初版本）识别默认，不凭图标数量猜测。
const factoryLayouts = [
    { pages: [[today, app('contacts'), app('moments'), app('weibo'), act('peek'), act('meet'), app('mail'), app('diary'), app('settings')], [...calendar, app('weather'), app('schedule'), app('feats')]] },
    { pages: [[today, ...NEWCOMERS, app('contacts'), app('moments'), app('weibo'), app('settings')], [...calendar, ...second]] },
    { pages: [[today, ...NEWCOMERS, app('contacts'), app('my-info'), app('moments'), app('weibo'), app('settings')], [...calendar, ...second]] },
    { pages: [[today, ...NEWCOMERS, app('my-info'), app('moments'), app('weibo'), app('settings')], [app('contacts'), ...calendar, ...second]] },
    { pages: [[today, ...NEWCOMERS, app('my-info'), app('moments'), app('weibo'), app('settings')], [app('contacts'), app('plaza'), ...calendar, ...second]] },
    { pages: [[today, ...NEWCOMERS, app('my-info'), app('moments'), app('weibo'), app('settings')], [...calendar, app('contacts'), act('peek'), app('mail'), app('diary'), act('meet'), app('schedule'), app('weather'), app('feats')]] },
    { pages: [DEFAULT_LAYOUT.pages[0].filter(item => item.ref !== 'fruit-time'), DEFAULT_LAYOUT.pages[1]] },
    DEFAULT_LAYOUT,
];
function isAutomatic(raw, installed) {
    if (!Array.isArray(raw?.pages) || !raw.pages.length) return true;
    if (raw.off?.length || !raw.pages.every(Array.isArray)) return false;
    const same = (a, b) => JSON.stringify(cleanItem(a)) === JSON.stringify(cleanItem(b));
    const rawKinds = raw.pages.flat().map(item => item?.kind);
    // 已经提供过但被用户拿下来的小组件不能恢复。
    if (Array.isArray(raw.offered) && NEWCOMERS.some(item => raw.offered.includes(item.kind) && !rawKinds.includes(item.kind))) return false;
    const refs = installed.map(a => a.id);
    return factoryLayouts.flatMap(base => [base, cleanLayout(base, { fallback: base, newcomers: NEWCOMERS })]).some(base => {
        if (raw.pages.length !== base.pages.length) return false;
        const existing = new Set(base.pages.flat().filter(i => i.kind === 'app').map(i => i.ref));
        return base.pages.every((page, n) => page.length <= raw.pages[n].length && page.every((item, i) => same(item, raw.pages[n][i])) &&
            raw.pages[n].slice(page.length).every(item => {
                // 旧 cleanLayout 自动追加安装的 App；编辑器手动添加的 ID 不同。
                if (item?.kind !== 'app' || item.id !== app(item.ref).id || existing.has(item.ref) || !refs.includes(item.ref) || !(n === base.pages.length - 1 || n === 0 && item.ref === 'fruit-time')) return false;
                existing.add(item.ref);
                return true;
            }));
    });
}

// 按画面实际能显示的东西和实测格高决定容量；出厂首页最多三排（12 枚）常用图标。
const FIRST_LINK_LIMIT = 12;
const priority = ['contacts', 'moments', 'weibo', 'fruit-time', 'peek', 'my-info', 'settings', 'schedule', 'mail', 'diary', 'meet', 'weather', 'feats', 'plaza'];
const rank = ({ item, drawn }) => item.kind === 'today' ? 0
    : drawn.link ? 1 + (priority.includes(item.ref) ? priority.indexOf(item.ref) : priority.length)
        : drawn.w === 4 ? 100 : 101;
export function packDefaultCells(cells, firstRows = 4, laterRows = 6) {
    firstRows = Math.max(3, Math.floor(firstRows) || 4);
    laterRows = Math.max(3, Math.floor(laterRows) || 6);
    const pages = [];
    const ensure = i => pages[i] ??= { cells: [], grid: Array.from({ length: i ? laterRows : firstRows }, () => [false, false, false, false]) };
    function place(page, cell) {
        const { w, h } = cell.drawn;
        for (let y = 0; y <= page.grid.length - h; y++) {
            for (let x = 0; x <= 4 - w; x++) {
                if (!page.grid.slice(y, y + h).every(row => row.slice(x, x + w).every(v => !v))) continue;
                for (let row = y; row < y + h; row++) page.grid[row].fill(true, x, x + w);
                page.cells.push({ ...cell, x, y });
                return true;
            }
        }
        return false;
    }
    function add(cell, from = 0) {
        if (!(cell.drawn.w >= 1 && cell.drawn.w <= 4 && cell.drawn.h >= 1 && cell.drawn.h <= laterRows)) throw new RangeError('主屏格子尺寸不合法');
        for (let i = from; ; i++) {
            const page = ensure(i);
            if (i === 0 && cell.drawn.link && page.cells.filter(c => c.drawn.link).length >= FIRST_LINK_LIMIT) continue;
            if (place(page, cell)) break;
        }
    }
    const ordered = [...cells].sort((a, b) => rank(a) - rank(b));
    const widgets = ordered.filter(c => rank(c) >= 100);
    ordered.filter(c => rank(c) < 100).forEach(c => add(c));
    if (widgets.length) {
        // 小组件能整组跟在入口后面才同页；不为了塞一张卡，把另外一张孤零零踢到新页。
        const i = Math.max(0, pages.length - 1), last = ensure(i);
        const trial = { cells: [...last.cells], grid: last.grid.map(row => row.some(Boolean) ? [true, true, true, true] : [...row]) };
        if (widgets.every(c => place(trial, c))) pages[i] = trial;
        else widgets.forEach(c => add(c, last.cells.length ? i + 1 : i));
    }
    return pages.length ? pages.map((page, i) => {
        if (i) {
            // 次页剩余图标独立成行，再成对排卡片，避免图标嵌进卡片间隙。
            const tidy = { cells: [], grid: page.grid.map(() => [false, false, false, false]) };
            const links = page.cells.filter(c => c.drawn.link), cards = page.cells.filter(c => !c.drawn.link).sort((a, b) => b.drawn.w - a.drawn.w || b.drawn.h - a.drawn.h);
            if (links.every(cell => place(tidy, cell))) {
                tidy.grid = tidy.grid.map(row => row.some(Boolean) ? [true, true, true, true] : row);
                if (cards.every(cell => place(tidy, cell))) page = tidy;
            }
        }
        return page.cells.sort((a, b) => a.y - b.y || a.x - b.x);
    }) : [[]];
}

export const layoutCodec = {
    validate: raw => !!raw && typeof raw === 'object' && !Array.isArray(raw),
    normalize(raw, installed) {
        const automatic = isAutomatic(raw, installed);
        const layout = cleanLayout(automatic ? null : raw, { fallback: DEFAULT_LAYOUT, newcomers: NEWCOMERS, frontApps: ['fruit-time'], apps: installed.filter(a => !a.hideFromHome && !DOCKED.includes(a.id)).map(a => a.id) });
        return { ...layout, ...(automatic && { automatic: true }) };
    },
};
