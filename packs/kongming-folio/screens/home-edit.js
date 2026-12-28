// 空明手札 · 整理主屏：拖着换位置、拖到边上翻页、点一下改内容和大小、从「添加」里拿小组件和装饰。
// 改的是一份草稿，点「完成」才存；点「取消」原样回去。
import { ITEM_KINDS, addItem, addPage, dropEmptyPages, findItem, itemKey, MAX_PAGES, moveItem, pageOf, patchItem, removeItem } from '../../../src/ui/home-layout.js';
import { btn, esc, icon } from '../parts.js';
import { DECOR, layoutCodec, SHORTCUTS, WIDGETS, kindName } from '../home-pages.js';
import { openGallery } from './backgrounds.js';
import { drawItem, pageDots } from './home-items.js';
import { showError, wire, withBusy } from './shared.js';

const drafts = new WeakMap();
export const editing = data => drafts.get(data) ?? null;
export function startEdit(ctx, layout = ctx.ui.homeLayout.get()) { drafts.set(ctx.data, { layout: structuredClone(layout), changed: false }); }

const SIZE_NAMES = { '1x1': '小', '2x1': '横条', '2x2': '方块', '4x1': '通栏', '4x2': '大', '4x3': '特大' };

const FIELDS = {
    note: item => `<label class="lv-field">写点什么<textarea name="text" rows="5" class="lv-textarea" maxlength="300">${esc(item.text)}</textarea></label>`,
    words: item => `<label class="lv-field">这一行写<input name="text" maxlength="40" value="${esc(item.text)}"></label>`,
    days: item => `<label class="lv-field">名字<input name="text" maxlength="20" value="${esc(item.text)}" placeholder="不填就跟着最近的纪念日"></label><label class="lv-field">日子<input name="date" value="${esc(item.date)}" placeholder="2027-01-01，每年都有就写 01-01" pattern="(\\d{4}-)?\\d{2}-\\d{2}"></label>`,
    pick: item => `<label class="lv-field">选项，一行一个<textarea name="options" rows="6" class="lv-textarea" placeholder="火锅&#10;面&#10;随便">${esc(item.options.join('\n'))}</textarea></label>`,
    photo: item => `<label class="lv-paperbtn lv-gallery-file">${icon('image', 17)} ${item.src ? '换一张' : '选一张照片'}<input type="file" name="file" class="lv-filepick" accept="image/png,image/jpeg,image/webp,image/gif"></label><label class="lv-field">照片下写一句<input name="text" maxlength="30" value="${esc(item.text)}" placeholder="可以不写"></label>`,
    sticker: item => `<label class="lv-paperbtn lv-gallery-file">${icon('image', 17)} ${item.src ? '换一张' : '选一张贴图'}<input type="file" name="file" class="lv-filepick" accept="image/png,image/webp,image/gif,image/jpeg"></label>`,
};
const PATCH = { pick: form => ({ options: form.options.value.split('\n') }), days: form => ({ text: form.text.value.trim(), date: form.date.value.trim() }) };

const formHTML = item => (FIELDS[item.kind] ? `<form class="lv-formstack">${FIELDS[item.kind](item)}<button type="submit" class="lv-btn lv-primary">保存</button></form>` : '');
/** 弹层里那张表单：选了图或点了保存，把改动交给 onPatch。 */
const formWires = (ctx, item, sheet, onPatch) => ({
    change: async e => {
        const file = e.target.type === 'file' && e.target.files?.[0];
        if (!file) return;
        try {
            const src = await withBusy(ctx, '正在放上来…', () => ctx.data.uploadBackground(file));
            const caption = sheet.querySelector('[name=text]')?.value;
            if (sheet.isConnected) onPatch({ src, ...(caption != null && { text: caption }) });
        } catch (error) { showError(ctx, error); }
    },
    submit: e => {
        const form = e.target.elements;
        if (form.date?.value && !/^(\d{4}-)?\d{2}-\d{2}$/.test(form.date.value.trim())) return ctx.ui.toast('日子写成 2027-01-01 或 01-01');
        return onPatch(PATCH[item.kind]?.(form) ?? { ...(form.text && { text: form.text.value.trim() }) });
    },
});

/** 平时点空便签、还没写选项的「帮我选」：只改这一件，不进整理。 */
export function fillItem(ctx, id) {
    const { ui } = ctx, layout = ui.homeLayout.get(), item = findItem(layout, id);
    if (!item) return;
    ui.sheet(`<h2>${esc(kindName(item.kind))}</h2>${formHTML(item)}${btn('close', '取消', 'lv-link')}`, {
        ariaLabel: kindName(item.kind),
        wire: sheet => wire(sheet, {}, formWires(ctx, item, sheet, async patch => {
            try { await ui.homeLayout.save(patchItem(layout, id, patch)); } catch (error) { showError(ctx, error); }
        })),
    });
}

export function editHome(el, ctx, { env, memory, backdrop }) {
    const { data, ui } = ctx, draft = drafts.get(data);
    const nameOf = item => (item.kind === 'app' ? env.apps.get(item.ref)?.name : item.kind === 'act' ? SHORTCUTS[item.ref]?.name : item.kind === 'ext' ? env.widgets.find(w => w.id === item.ref)?.name : kindName(item.kind)) ?? '';
    /** 不在这部手机里出现的（比如剧情手机里的信箱）不画，但位置留着。 */
    const visible = item => (item.kind === 'app' ? env.apps.has(item.ref) : item.kind === 'act' ? env.can(item.ref) : true);
    const cell = item => {
        if (!visible(item)) return '';
        const [w, h] = (item.size ?? '1x1').split('x');
        const drawn = drawItem(env, item) ?? { w, h, html: `<div class="lv-hblank"><b>${esc(kindName(item.kind))}</b><small>有内容时才显示</small></div>` };
        const name = nameOf(item);
        return `<div class="lv-cell" data-kind="${item.kind}" data-item="${item.id}" ${drawn.bare ? 'data-bare' : ''} style="--w:${drawn.w};--h:${drawn.h}"><div class="lv-cellbody" inert>${drawn.html}</div>${btn('item:' + item.id, '', 'lv-cellgrip', `${name}：按住拖动，点一下更多`)}${btn('drop:' + item.id, icon('close', 11), 'lv-cellx', `把${name}拿下来`)}</div>`;
    };
    const pager = () => el.querySelector('.lv-homepages');
    function paint() {
        const { pages } = draft.layout, at = Math.min(memory.page, pages.length - 1);
        memory.page = at;
        const html = pages.map((items, i) => `<section class="lv-homepage" data-page-index="${i}" aria-label="第 ${i + 1} 页"><div class="lv-homegrid">${items.map(cell).join('')}</div>${items.some(visible) ? '' : '<p class="lv-homevoid">这页还空着，点下面「添加」</p>'}</section>`).join('');
        if (el.querySelector('.lv-homebar')) {
            pager().innerHTML = html;
            el.querySelector('.lv-homedots').outerHTML = pageDots(pages.length, at);
        } else {
            el.innerHTML = `${backdrop}<div class="lv-home" data-editing><header class="lv-homeedit"><b>整理主屏</b><small>按住拖动，拖到边上翻页</small>${btn('new-page', `${icon('add', 15)}新一页`, 'lv-paperbtn')}</header><div class="lv-homepages">${html}</div>${pageDots(pages.length, at)}</div>
                <nav class="lv-dock lv-homebar" aria-label="整理主屏">${[['undo', 'back', '取消'], ['add', 'add', '添加'], ['wallpaper', 'image', '壁纸'], ['done', 'check', '完成']].map(([act, glyph, text]) => btn(act, `<span>${icon(glyph, 22)}</span>${text}`)).join('')}</nav>`;
        }
        scrollTo(at, false);
    }
    const scrollTo = (page, smooth = true) => pager()?.scrollTo?.({ left: page * pager().clientWidth, behavior: smooth ? 'smooth' : 'instant' });
    const change = next => { draft.layout = next; draft.changed = true; draft.reset = false; paint(); };
    async function finish() {
        try {
            if (draft.changed) await ui.homeLayout.save(draft.reset ? null : dropEmptyPages(draft.layout));
            drafts.delete(data);
            ui.refresh();
        } catch (error) { showError(ctx, error); }
    }

    function openItem(id) {
        const item = findItem(draft.layout, id);
        if (!item) return;
        const page = pageOf(draft.layout, id), items = draft.layout.pages[page].filter(visible), at = items.findIndex(other => other.id === id);
        const sizes = ITEM_KINDS[item.kind]?.sizes ?? [];
        ui.sheet(`<h2>${esc(nameOf(item))}</h2>${formHTML(item)}
            ${sizes.length > 1 ? `<div class="lv-options" role="group" aria-label="大小">${sizes.map(size => btn('size:' + size, SIZE_NAMES[size], `lv-choice ${item.size === size ? 'lv-selected' : ''}`)).join('')}</div>` : ''}
            <div class="lv-morelist">${at > 0 ? btn('go-prev', '往前挪一格', 'lv-paperbtn') : ''}${at < items.length - 1 ? btn('go-next', '往后挪一格', 'lv-paperbtn') : ''}${page > 0 ? btn('go-left', '放到上一页', 'lv-paperbtn') : ''}${page + 1 < MAX_PAGES ? btn('go-right', page + 1 < draft.layout.pages.length ? '放到下一页' : '放到新的一页', 'lv-paperbtn') : ''}${btn('take-down', '拿下来', 'lv-paperbtn')}</div>
            ${btn('close', '关闭', 'lv-link')}`, {
            ariaLabel: nameOf(item),
            wire: sheet => wire(sheet, {
                size: size => { ui.closeSheet(); change(patchItem(draft.layout, id, { size })); },
                'go-prev': () => { ui.closeSheet(); change(moveItem(draft.layout, id, page, items[at - 1].id)); },
                'go-next': () => { ui.closeSheet(); change(moveItem(draft.layout, id, page, items[at + 2]?.id)); },
                'go-left': () => { ui.closeSheet(); memory.page = page - 1; change(moveItem(draft.layout, id, page - 1)); },
                'go-right': () => { ui.closeSheet(); memory.page = page + 1; change(moveItem(draft.layout, id, page + 1)); },
                'take-down': () => { ui.closeSheet(); drop(id); },
            }, formWires(ctx, item, sheet, patch => { ui.closeSheet(); if (drafts.get(data) === draft) change(patchItem(draft.layout, id, patch)); })),
        });
    }
    function drop(id) {
        const item = findItem(draft.layout, id);
        if (item?.kind === 'app' && item.ref === 'settings') return ui.toast('「设置」要留着，不然找不到开关');
        change(removeItem(draft.layout, id));
    }

    function openAdd() {
        const used = new Set(draft.layout.pages.flat().map(itemKey).filter(Boolean));
        const free = (kind, ref) => !used.has(ref ? `${kind}:${ref}` : kind);
        const row = ([kind, [name, desc]]) => btn('put:' + kind, `<b>${name}</b><small>${desc}</small>`, 'lv-addrow');
        const links = [...[...env.apps.values()].filter(a => free('app', a.id)).map(a => ['app', a.id, a.name, a.icon || icon(a.iconName ?? a.id, 24)]),
            ...Object.entries(SHORTCUTS).filter(([ref]) => free('act', ref) && env.can(ref)).map(([ref, cut]) => ['act', ref, cut.name, icon(cut.icon, 24)])];
        ui.sheet(`<h2>添加到第 ${memory.page + 1} 页</h2><div class="lv-addlist">
            ${links.length ? `<h3>图标</h3><div class="lv-addicons">${links.map(([kind, ref, name, glyph]) => btn(`put:${kind}:${esc(ref)}`, `<span>${glyph}</span><small>${esc(name)}</small>`, 'lv-app')).join('')}</div>` : ''}
            <h3>小组件</h3>${Object.entries(WIDGETS).filter(([kind]) => free(kind)).map(row).join('')}${env.widgets.filter(w => free('ext', w.id)).map(w => btn(`put:ext:${esc(w.id)}`, `<b>${esc(w.name ?? w.id)}</b><small>${esc(w.description ?? '另外装的小组件')}</small>`, 'lv-addrow')).join('')}
            <h3>装饰</h3>${Object.entries(DECOR).map(row).join('')}</div>
            <div class="lv-sheetactions">${btn('reset-home', '恢复默认摆法', 'lv-link')}${btn('close', '关闭', 'lv-paperbtn')}</div>`, {
            ariaLabel: '添加到主屏',
            wire: (sheet, close) => wire(sheet, {
                put: arg => {
                    const [kind, ...rest] = arg.split(':'), before = new Set(draft.layout.pages.flat().map(item => item.id));
                    close();
                    change(addItem(draft.layout, memory.page, { kind, ref: rest.join(':') }));
                    const added = draft.layout.pages.flat().find(item => !before.has(item.id));
                    if (!added) return ui.toast('这一页放满了，换一页再放');
                    el.querySelector(`[data-item="${added.id}"]`)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
                    if (FIELDS[kind]) openItem(added.id);
                },
                'reset-home': () => { close(); memory.page = 0; change(layoutCodec.normalize(null, ui.apps())); draft.reset = true; ui.toast('已摆回默认，点「完成」生效'); },
            }),
        });
    }

    paint();
    ui.onRefresh(() => {}); // 正拖着，别让时钟之类的刷新重画
    wire(el, {
        page: i => scrollTo(Number(i)),
        item: id => { if (!drag.justDropped()) openItem(id); },
        drop,
        add: openAdd,
        'new-page': () => { if (draft.layout.pages.length >= MAX_PAGES) return ui.toast(`最多 ${MAX_PAGES} 页`); memory.page = draft.layout.pages.length; change(addPage(draft.layout)); },
        wallpaper: () => openGallery(ctx, 'home'),
        undo: () => { drafts.delete(data); ui.refresh(); },
        done: finish,
    });
    const drag = wireDrag(el, pager(), {
        page: () => memory.page, pages: () => draft.layout.pages.length, turn: page => { memory.page = page; scrollTo(page); },
        land: (id, page, before) => change(moveItem(draft.layout, id, page, before)),
    });
}

/** 拖动：拎起一份影子跟着手走，原处留个淡印；停在谁的左半边就插到谁前面，停在页边半秒多翻页。 */
function wireDrag(el, pager, { page, pages, turn, land }) {
    let held = null, dropped = 0;
    const none = { justDropped: () => false };
    if (!pager?.addEventListener) return none;
    const win = el.ownerDocument.defaultView;
    const clear = () => {
        if (!held) return;
        win.clearTimeout(held.turning);
        held.ghost?.remove();
        held.cell.removeAttribute('data-lifted');
        el.querySelector('[data-landing]')?.removeAttribute('data-landing');
        held = null;
    };
    const lift = () => {
        const box = held.cell.getBoundingClientRect(), home = el.getBoundingClientRect(), scale = home.width / el.offsetWidth || 1;
        held.scale = scale;
        held.ghost = held.cell.cloneNode(true);
        held.ghost.className = 'lv-cell lv-cellghost';
        Object.assign(held.ghost.style, { width: `${box.width / scale}px`, height: `${box.height / scale}px`, left: `${(box.left - home.left) / scale}px`, top: `${(box.top - home.top) / scale}px` });
        el.append(held.ghost);
        held.cell.setAttribute('data-lifted', '');
    };
    const target = (x, y) => {
        const grid = el.querySelector(`[data-page-index="${page()}"] .lv-homegrid`);
        const cells = [...grid.children].filter(node => node !== held.cell);
        const over = cells.find(node => { const r = node.getBoundingClientRect(); return y >= r.top && y <= r.bottom && x >= r.left && x <= r.right; });
        if (!over) {
            const after = cells.find(node => { const r = node.getBoundingClientRect(); return r.top > y || (y <= r.bottom && r.left > x); });
            return { before: after?.dataset.item ?? null, node: after };
        }
        const r = over.getBoundingClientRect();
        const next = x < r.left + r.width / 2 ? over : cells[cells.indexOf(over) + 1];
        return { before: next?.dataset.item ?? null, node: next };
    };
    pager.addEventListener('pointerdown', e => {
        const grip = e.target.closest('.lv-cellgrip');
        if (!grip || e.button || held) return;
        held = { cell: grip.closest('.lv-cell'), id: grip.closest('.lv-cell').dataset.item, x: e.clientX, y: e.clientY, pointer: e.pointerId };
    });
    pager.addEventListener('pointermove', e => {
        if (!held || e.pointerId !== held.pointer) return;
        const dx = e.clientX - held.x, dy = e.clientY - held.y;
        if (!held.ghost) { if (Math.hypot(dx, dy) < 7) return; lift(); pager.setPointerCapture?.(e.pointerId); }
        held.ghost.style.transform = `translate(${dx / held.scale}px,${dy / held.scale}px) scale(1.05)`;
        el.querySelector('[data-landing]')?.removeAttribute('data-landing');
        held.at = target(e.clientX, e.clientY);
        held.at.node?.setAttribute('data-landing', '');
        const box = pager.getBoundingClientRect(), edge = e.clientX < box.left + 26 ? -1 : e.clientX > box.right - 26 ? 1 : 0;
        if (edge === held.edge) return;
        win.clearTimeout(held.turning);
        held.edge = edge;
        const step = () => {
            const next = page() + edge;
            if (!held || !edge || next < 0 || next >= pages()) return;
            turn(next);
            held.at = { before: null };
            held.turning = win.setTimeout(step, 1000);
        };
        if (edge) held.turning = win.setTimeout(step, 550);
    });
    pager.addEventListener('pointerup', e => {
        if (!held || e.pointerId !== held.pointer) return;
        const { ghost, id, at } = held;
        clear();
        if (ghost) { dropped = Date.now(); land(id, page(), at?.before ?? null); }
    });
    pager.addEventListener('pointercancel', clear);
    return { justDropped: () => Date.now() - dropped < 350 };
}
