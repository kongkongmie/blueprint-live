// 主屏布局的纯数据与操作（无 DOM，不认识任何长相）：几页，每页一串按顺序排的东西，四格一行自己往下流。
// 版式包拿它做 layoutCodec；想要别的排法的版式包可以完全不用。
import { safeImageSrc } from '../media/sanitize.js';

export const MAX_PAGES = 9;
export const MAX_ITEMS = 48; // 每页
const ROOMY = 12; // 第一页占到这么多格以内，才塞得下新来的卡
const text = (value, max) => String(value ?? '').replace(/\r/g, '').slice(0, max);
const day = value => (/^(?:\d{4}-)?\d{2}-\d{2}$/.test(value ?? '') ? value : '');

/** 小组件与装饰。sizes 是能选的「宽x高」（格），第一个是默认；only 表示一部手机里只放一个。 */
export const ITEM_KINDS = Object.freeze({
    today: { sizes: ['4x2'], only: true },
    read: { sizes: ['2x2', '4x1', '4x2'], only: true },
    heart: { sizes: ['2x2', '4x1', '4x2'], only: true },
    now: { sizes: ['4x1'], only: true },
    weather: { sizes: ['4x1', '2x2'], only: true },
    calendar: { sizes: ['2x2'], only: true },
    days: { sizes: ['2x2', '2x1'], clean: raw => ({ text: text(raw.text, 20), date: day(raw.date) }) },
    note: { sizes: ['2x2', '4x1', '4x2'], clean: raw => ({ text: text(raw.text, 300) }) },
    pick: { sizes: ['2x2', '4x1'], clean: raw => ({ options: (Array.isArray(raw.options) ? raw.options : []).map(o => text(o, 20).trim()).filter(Boolean).slice(0, 20) }) },
    words: { sizes: ['4x1', '2x1'], clean: raw => ({ text: text(raw.text, 40) }) },
    photo: { sizes: ['2x2', '4x2', '4x3'], clean: raw => ({ src: safeImageSrc(raw.src), text: text(raw.text, 30) }) },
    sticker: { sizes: ['1x1', '2x2'], clean: raw => ({ src: safeImageSrc(raw.src) }) },
    gap: { sizes: ['1x1', '2x1', '4x1'] },
    ext: { sizes: ['2x2', '4x1', '4x2', '2x1'], clean: raw => ({ ref: text(raw.ref, 80) }) },
});
const LINKS = ['app', 'act']; // 图标：App 或快捷入口，占一格，同一个只放一次

let serial = 0;
export const itemId = () => `h${Date.now().toString(36)}${(serial++).toString(36)}`;
/** 只放一个的东西，用它当身份。 */
export const itemKey = item => (LINKS.includes(item.kind) ? `${item.kind}:${item.ref}` : item.kind === 'ext' ? `ext:${item.ref}` : ITEM_KINDS[item.kind]?.only ? item.kind : '');

export function cleanItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = /^[\w-]{1,40}$/.test(raw.id ?? '') ? raw.id : itemId();
    if (LINKS.includes(raw.kind)) return raw.ref ? { id, kind: raw.kind, ref: text(raw.ref, 80) } : null;
    if (!Object.hasOwn(ITEM_KINDS, raw.kind)) return null;
    const { sizes, clean } = ITEM_KINDS[raw.kind];
    return { id, kind: raw.kind, size: sizes.includes(raw.size) ? raw.size : sizes[0], ...clean?.(raw) };
}

/** 收拾一份存下来的布局：认不得的丢掉，重复的只留第一个；没放过的 App 补到最后一页，用户拿下来的（off）不补。
 *  newcomers：后来才有的小组件，没给过的（offered）补一次：第一页空就放「今天」后面，摆满了就放第二页最前，不挤开用户的图标。 */
export function cleanLayout(raw, { fallback, apps = [], newcomers = [], frontApps = [] } = {}) {
    const from = Array.isArray(raw?.pages) && raw.pages.length ? raw : fallback;
    const seen = new Set(), ids = new Set();
    const pages = from.pages.slice(0, MAX_PAGES).map(page => (Array.isArray(page) ? page : []).slice(0, MAX_ITEMS).map(cleanItem).filter(item => {
        const key = item && itemKey(item);
        if (!item || ids.has(item.id) || (key && seen.has(key))) return false;
        ids.add(item.id);
        if (key) seen.add(key);
        return true;
    }));
    const off = [...new Set((Array.isArray(from.off) ? from.off : []).filter(id => typeof id === 'string' && !seen.has('app:' + id)))].slice(0, 100);
    for (const ref of apps) if (!seen.has('app:' + ref) && !off.includes(ref)) {
        const page = frontApps.includes(ref) && pages[0].length < MAX_ITEMS ? pages[0] : pages.at(-1);
        page.push({ id: 'app-' + ref.replace(/[^\w-]/g, '_').slice(0, 30), kind: 'app', ref });
    }
    const given = new Set(Array.isArray(from.offered) ? from.offered : []);
    const late = newcomers.filter(item => !given.has(item.kind) && !seen.has(item.kind) && !ids.has(item.id));
    const cells = pages[0].reduce((n, item) => { const [w, h] = (item.size ?? '1x1').split('x'); return n + w * h; }, 0);
    if (late.length) {
        const roomy = cells <= ROOMY || pages.length >= MAX_PAGES;
        if (!roomy && !pages[1]) pages.push([]);
        const page = pages[roomy ? 0 : 1];
        page.splice(roomy ? page.findIndex(item => item.kind === 'today') + 1 : 0, 0, ...late.map(cleanItem));
    }
    return { pages, off, ...(newcomers.length && { offered: newcomers.map(item => item.kind) }) };
}

const find = (layout, id) => {
    for (const [page, items] of layout.pages.entries()) { const at = items.findIndex(item => item.id === id); if (at >= 0) return { page, at, item: items[at] }; }
    return null;
};
export const findItem = (layout, id) => find(layout, id)?.item ?? null;
export const pageOf = (layout, id) => find(layout, id)?.page ?? -1;

/** 挪到某页某件东西之前；before 为空就放到页尾。page 等于页数时新开一页。 */
export function moveItem(layout, id, page, before = null) {
    if (id === before) return layout;
    const from = find(layout, id);
    if (!from || page < 0 || page > layout.pages.length || page >= MAX_PAGES) return layout;
    if (page !== from.page && (layout.pages[page]?.length ?? 0) >= MAX_ITEMS) return layout;
    const next = structuredClone(layout);
    if (page === next.pages.length) next.pages.push([]);
    next.pages[from.page].splice(from.at, 1);
    const at = before ? next.pages[page].findIndex(item => item.id === before) : -1;
    next.pages[page].splice(at < 0 ? next.pages[page].length : at, 0, from.item);
    return next;
}
export function removeItem(layout, id) {
    const from = find(layout, id);
    if (!from) return layout;
    const next = structuredClone(layout);
    next.pages[from.page].splice(from.at, 1);
    if (from.item.kind === 'app') next.off.push(from.item.ref);
    return next;
}
export function addItem(layout, page, raw) {
    const item = cleanItem({ ...raw, id: itemId() });
    if (!item || !layout.pages[page]) return layout;
    const key = itemKey(item);
    if (key && layout.pages.flat().some(other => itemKey(other) === key)) return layout;
    const next = structuredClone(layout);
    if (next.pages[page].length >= MAX_ITEMS) return layout;
    next.pages[page].push(item);
    if (item.kind === 'app') next.off = next.off.filter(ref => ref !== item.ref);
    return next;
}
export function patchItem(layout, id, patch) {
    const from = find(layout, id);
    if (!from) return layout;
    const next = structuredClone(layout);
    next.pages[from.page][from.at] = cleanItem({ ...from.item, ...patch, id, kind: from.item.kind });
    return next;
}
export function addPage(layout) {
    return layout.pages.length >= MAX_PAGES ? layout : { ...structuredClone(layout), pages: [...structuredClone(layout.pages), []] };
}
/** 收工：空页去掉，第一页总在。 */
export const dropEmptyPages = layout => ({ ...layout, pages: layout.pages.filter((items, i) => !i || items.length) });
