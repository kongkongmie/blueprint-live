// 空明手札 · 主屏默认怎么摆，以及 App 之外的快捷入口和小组件的名字。布局本身由内核收拾（src/ui/home-layout.js）。
import { cleanItem, cleanLayout } from '../../src/ui/home-layout.js';

export const DOCKED = ['list', 'diy']; // 底栏已有的不在页面里重复

const app = ref => ({ id: 'app-' + ref, kind: 'app', ref });
const act = ref => ({ id: 'act-' + ref, kind: 'act', ref });
/** 后来才有的卡：旧布局自动补一次，拿下来就不再补。 */
const NEWCOMERS = [{ id: 'read', kind: 'read' }, { id: 'heart', kind: 'heart' }];
const previousDefault = {
    pages: [
        [{ id: 'today', kind: 'today' }, ...NEWCOMERS, app('my-info'), app('fruit-time'), app('moments'), app('weibo'), app('settings')],
        [{ id: 'calendar', kind: 'calendar' }, { id: 'days', kind: 'days' }, { id: 'weather', kind: 'weather' }, app('contacts'), act('peek'), app('mail'), app('diary'), act('meet'), app('schedule'), app('weather'), app('feats'), app('plaza')],
    ],
    off: [],
    offered: NEWCOMERS.map(item => item.kind),
};

export const DEFAULT_LAYOUT = {
    pages: [
        [{ id: 'today', kind: 'today' }, app('contacts'), app('my-info'), app('weather'), app('settings'), app('moments'), app('weibo'), act('meet'), app('feats')],
        [{ id: 'weather', kind: 'weather' }, ...NEWCOMERS, { id: 'calendar', kind: 'calendar' }, { id: 'days', kind: 'days' }, app('fruit-time'), act('peek'), app('schedule'), app('mail'), app('diary'), app('plaza')],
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
    { pages: [previousDefault.pages[0].filter(item => item.ref !== 'fruit-time'), previousDefault.pages[1]] },
    previousDefault,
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

// 出厂桌面：两页，上面卡片、下面图标。首页固定两排，短屏向下滚而非把应用挤到第三页。
const FIRST_LINK_LIMIT = 8;
const priority = ['contacts', 'my-info', 'weather', 'settings', 'moments', 'weibo', 'meet', 'feats', 'fruit-time', 'peek', 'schedule', 'mail', 'diary', 'plaza'];
const rank = ({ item }) => priority.includes(item.ref) ? priority.indexOf(item.ref) : priority.length;
export function packDefaultCells(cells) {
    const links = cells.filter(c => c.drawn.link).sort((a, b) => rank(a) - rank(b));
    const cards = cells.filter(c => !c.drawn.link);
    function page(widgets, icons) {
        const grid = [], placed = [];
        const ensureRows = n => { while (grid.length < n) grid.push([false, false, false, false]); };
        for (const cell of [...widgets].sort((a, b) => b.drawn.w - a.drawn.w || b.drawn.h - a.drawn.h)) {
            const { w, h } = cell.drawn;
            if (!(w >= 1 && w <= 4 && h >= 1 && h <= 8)) throw new RangeError('主屏格子尺寸不合法');
            place: for (let y = 0; ; y++) {
                ensureRows(y + h);
                for (let x = 0; x <= 4 - w; x++) {
                    if (!grid.slice(y, y + h).every(row => row.slice(x, x + w).every(v => !v))) continue;
                    for (let r = y; r < y + h; r++) grid[r].fill(true, x, x + w);
                    placed.push({ ...cell, x, y });
                    break place;
                }
            }
        }
        // 新的一行开始排入口，不挤进小组件的空格。短屏可以垂直滚动。
        return [...placed.sort((a,b) => a.y-b.y || a.x-b.x), ...icons.map((cell, i) => ({ ...cell, x: i % 4, y: grid.length + Math.floor(i / 4) }))];
    }
    const first = page(cards.filter(c => c.item.kind === 'today'), links.slice(0, FIRST_LINK_LIMIT));
    const second = page(cards.filter(c => c.item.kind !== 'today'), links.slice(FIRST_LINK_LIMIT));
    return second.length ? [first, second] : [first];
}

export const layoutCodec = {
    validate: raw => !!raw && typeof raw === 'object' && !Array.isArray(raw),
    normalize(raw, installed) {
        const automatic = isAutomatic(raw, installed);
        const layout = cleanLayout(automatic ? null : raw, { fallback: DEFAULT_LAYOUT, newcomers: NEWCOMERS, frontApps: ['fruit-time'], apps: installed.filter(a => !a.hideFromHome && !DOCKED.includes(a.id)).map(a => a.id) });
        return { ...layout, ...(automatic && { automatic: true }) };
    },
};
