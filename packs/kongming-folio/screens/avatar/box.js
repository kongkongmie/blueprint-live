import { safeImageSrc } from '../../../../src/apps/kit.js';
import { btn, esc, icon, portrait } from '../../parts.js';
import { showError, sw, wire } from '../shared.js';

const image = src => /^(?:\/(?!\/)|data:)/.test(safeImageSrc(src)) ? `<img src="${esc(safeImageSrc(src))}" alt="">` : portrait('默认');
const option = (value, label, active) => `<option value="${esc(value)}" ${value === active ? 'selected' : ''}>${esc(label)}</option>`;
const action = (id, label) => btn(id, label, 'lv-paperbtn');

export function faceNote(msg, label) {
    return `<div class="lv-face-note" data-msg-id="${esc(msg.id)}">${btn('face-view:' + msg.id, image(msg.avatar) + esc(label || 'TA') + ' 换了头像' + icon('right', 13))}</div>`;
}

export function previewFace(ctx, msg) {
    if (msg?.kind !== 'avatar') return;
    ctx.ui.sheet(`<div class="lv-face-large">${image(msg.avatar)}</div>${action('close', '收起')}`, { ariaLabel: '换上的头像' });
}

// 从编辑页打开时保存原有表单节点，返回时保留输入、焦点和滚动位置。
export function avatarBox(ctx, id, parent, update) {
    const { data, ui } = ctx;
    const api = data.avatarBox;
    const initial = api.inspect(id);
    const mine = id === 'me';
    const name = mine ? '我' : initial.people.find(x => x.id === id)?.name || 'TA';
    const sheet = parent || ui.sheet('', { ariaLabel: '头像盒' });
    if (!sheet) return;
    const scroll = sheet.scrollTop;
    const trigger = sheet.ownerDocument.activeElement;
    const previous = [...sheet.childNodes];
    const root = sheet.ownerDocument.createElement('div');
    root.className = 'lv-facebox';
    sheet.replaceChildren(root);
    for (const evt of ['click', 'input', 'change', 'submit']) root.addEventListener(evt, e => e.stopPropagation());
    let busy = false;
    const leave = () => {
        if (parent) {
            sheet.replaceChildren(...previous);
            update?.(api.inspect(id).current);
            sheet.scrollTop = scroll;
            trigger?.focus({ preventScroll: true });
        } else {
            ui.closeSheet();
            update?.();
        }
    };
    const show = (title, body, handlers, back = list) => {
        root.innerHTML = `<header><h2>${esc(title)}</h2>${btn('return-box', back === leave ? '完成' : '返回', 'lv-link')}</header>${body}`;
        sheet.scrollTop = 0;
        wire(root, { 'return-box': () => { if (!busy) back(); }, ...handlers });
        sheet.focus({ preventScroll: true });
    };
    const change = async (action, item, next = list) => {
        if (busy) return;
        busy = true;
        try {
            await api.change(id, initial.target, action, item);
            if (root.isConnected) next();
        } catch (e) { showError(ctx, e); }
        finally { busy = false; }
    };
    function list() {
        const { current, auto, readOnly, rows, past } = api.inspect(id);
        const thumb = current || (mine ? data.getIdentity().avatar : data.getContactAvatar?.(id));
        const active = rows.find(row => row.avatar === current);
        const put = readOnly ? '' : `<label class="lv-btn lv-primary lv-face-put">${icon('plus', 17)}放图<input class="lv-filepick" type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="放图"></label>`;
        const pairKey = row => rows.findIndex(x => x.id === row.pair);
        const pairs = rows.filter((x, i) => pairKey(x) > i);
        const tile = (row, i) => {
            const pair = pairs.findIndex(x => x.id === row.id || x.id === row.pair);
            const tag = pair < 0 ? '' : `<i>${icon('heart', 13)}${pairs.length > 1 ? pair + 1 : ''}</i>`;
            const caption = (row.only ? icon('lock', 13) : '') + esc(row.name);
            return btn('tile:' + i, `<span>${image(row.avatar)}${tag}</span><small>${caption}</small>`,
                'lv-face-tile' + (row === active ? ' lv-face-active' : ''), row.name);
        };
        show('头像盒', `<div class="lv-face-now">${thumb ? image(thumb) : portrait(mine ? 'me' : data.getContact(id))}
            <div><b>${esc(name)}</b><small>正在用 · ${esc(active?.name || (current ? '自选头像' : '默认头像'))}</small></div></div>
            ${mine ? '' : sw('auto', '让 TA 自己换头像', '', auto, readOnly)}
            ${rows.length ? `<div class="lv-face-bar"><b>盒中收藏</b>${put}</div><div class="lv-face-grid">${rows.map(tile).join('')}</div>` :
        `<div class="lv-face-empty">${icon('image', 38)}<p>放张喜欢的图，看看谁会先用上。</p>${put}</div>`}
            ${past.length ? `<div class="lv-face-bar"><b>用过的头像</b></div><div class="lv-face-grid lv-face-past">${past.map((src, i) =>
        btn('past:' + i, image(src), '', src ? '换回这张' : '恢复默认')).join('')}</div>` : ''}`, {
            auto: () => change('toggle', { auto: !auto }),
            tile: i => detail(rows[i]),
            past: i => detail({ avatar: past[i], name: past[i] ? '用过的头像' : '默认头像' }),
        }, leave);
        const input = root.querySelector('input');
        if (input) input.onchange = () => {
            const file = input.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => edit({ avatar: reader.result, name: '' }, file);
            reader.readAsDataURL(file);
        };
    }
    function detail(row) {
        const { readOnly, current, rows, people } = api.inspect(id);
        const other = rows.find(x => x.id === row.pair);
        const only = row.only && people.find(x => x.id === row.only)?.name;
        const note = [other && '与「' + other.name + '」成对', only && '仅 ' + only + ' 可见'].filter(Boolean).join(' · ');
        show(row.name, `<div class="lv-face-large">${image(row.avatar)}</div>
            ${note ? `<p class="lv-note">${esc(note)}</p>` : ''}
            ${readOnly ? '' : `<div class="lv-sheetactions">${row.id ? action('edit', '编辑') : ''}
            ${current === row.avatar ? '正在用' : btn('wear', mine ? '我用这张' : '给 TA 换上', 'lv-primary')}</div>
            ${row.id ? btn('remove', '移出头像盒', 'lv-link lv-face-remove') : ''}`}`, {
            edit: () => edit(row),
            wear: () => change('use', { avatar: row.avatar }, leave),
            remove: () => show('移出头像盒？', `<p>${row.used ? '这张有人正在用。移出后，当前头像和使用记录都会保留。' : '移出后，TA 就不能再从盒子里选这张了。'}</p>
                <div class="lv-sheetactions">${action('cancel', '取消')}${btn('confirm', '移出', 'lv-primary')}</div>`, {
                cancel: () => detail(row), confirm: () => change('remove', { id: row.id, confirm: true }),
            }, () => detail(row)),
        });
    }
    function edit(row, file) {
        const { rows, people } = api.inspect(id);
        show(file ? '放进盒子' : '编辑头像', `<div class="lv-face-large lv-face-sample">${image(row.avatar)}</div>
            <label class="lv-field">短名字<input name="short" maxlength="16" placeholder="小猫·左" value="${esc(row.name)}"></label>
            <label class="lv-field">和哪张是一对<select name="pair"><option value="">不配对</option>${rows.filter(x => x.id !== row.id).map(x =>
        option(x.id, x.name + (x.pair && x.pair !== row.id ? '（重新配对）' : ''), row.pair)).join('')}</select></label>
            <label class="lv-field">谁可以选<select name="only"><option value="">所有联系人</option>${people.map(x => option(x.id, '只给 ' + x.name, row.only)).join('')}</select></label>
            <div class="lv-sheetactions">${btn('keep', file ? '放进盒子' : '保存', 'lv-primary')}</div>`, {
            keep: () => {
                const value = key => root.querySelector('[name=' + key + ']').value;
                change(file ? 'add' : 'edit', { id: row.id, file, name: value('short'), only: value('only'), pair: value('pair') });
            },
        });
    }
    list();
}
