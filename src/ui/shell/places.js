// 设置里看到哪、从哪一页点出去的：改完一项或去别的页转一圈，回来还在原处。
const KEEP = new Set(['settings', 'diy', 'draw']);
const idOf = path => String(path ?? '').split('/')[0];
const scroller = page => page.querySelector?.('.lv-thread, .lv-folio, .lv-diy, .lv-scroll');

export function createPlaces() {
    const drafts = new Map(), pages = new Map();
    const trail = [];
    const detail = path => /^(?:chat\/[^/]+\/(?:profile|info|search)|moments\/of\/[^/]+)$/.test(path);
    let returning = false;
    const tops = new Map();
    let shown = '', origin = '';
    return {
        /** 换页前。到了主屏就算离开设置，下次从头看。 */
        pageMemory(path) {
            if (!pages.has(path)) pages.set(path, {});
            return pages.get(path);
        },
        contactBack: fallback => trail.at(-1) || fallback,
        leave(from, to) {
            returning = trail.at(-1) === to;
            if (returning) trail.pop();
            else if (detail(to) && from && from !== to) trail.push(from);
            else if (!detail(to)) { trail.length = 0; drafts.clear(); pages.clear(); }
            if (idOf(to) === 'home') { origin = ''; tops.clear(); }
            else if (idOf(from) === 'settings' && idOf(to) !== 'settings') origin = from;
        },
        /** 重画前记下旧页的位置。收起时量不到，不记。 */
        save(page, hidden) {
            if (hidden || (!KEEP.has(idOf(shown)) && !trail.includes(shown))) return;
            const input = page.querySelector?.('.lv-compose input, [data-search], [data-contact-search]');
            if (input?.value) drafts.set(shown, input.value);
            const box = scroller(page);
            if (box) tops.set(shown, box.scrollTop);
        },
        /** 重画后放回去。页面自己跳过位置的（接口页的某一段）不动。 */
        restore(page, path) {
            shown = path;
            if (returning && drafts.has(path)) {
                const input = page.querySelector?.('.lv-compose input, [data-search], [data-contact-search]');
                if (input) {
                    input.value = drafts.get(path);
                    input.dispatchEvent?.(new input.ownerDocument.defaultView.Event('input', { bubbles:true }));
                }
                drafts.delete(path);
            }
            const top = (returning || KEEP.has(idOf(path))) && tops.get(path), box = top && scroller(page);
            if (returning && tops.has(path)) {
                const target = scroller(page);
                if (target) target.scrollTop = tops.get(path);
                tops.delete(path);
                returning = false;
                return;
            }
            returning = false;
            if (box && !box.scrollTop) box.scrollTop = top;
        },
        /** 返回键去哪：从设置的某一页点进来的，就回那一页。 */
        backTo: fallback => origin || fallback,
    };
}
