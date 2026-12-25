import { buildSavesView } from '../../../src/apps/saves-view.js';
import { btn, esc, icon } from '../parts.js';
import { showError, wire } from './shared.js';

function row(item, action = '') {
    const preview = item.lines.map(line => `<p>${esc(line)}</p>`).join('');
    const title = `<span><b>${esc(item.detail)}</b><small>${esc(item.lines.at(-1) || item.name)}</small></span>`;
    const mark = item.active ? '<em>当前</em>' : icon('right', 16);
    return `<details class="lv-save-row${item.active ? ' lv-save-active' : ''}"><summary>${title}${mark}</summary>`
        + `<div class="lv-save-preview"><small>${esc(item.name)}</small>${preview || '<p>暂无可预览的消息</p>'}${action}</div></details>`;
}

export function savesSection(data, id) {
    const v = buildSavesView(data, id);
    if (!v.items.length) return '';
    return `<section class="lv-saves"><h3>存档 <small>${v.items.length} 份 · 点开预览</small></h3>`
        + v.items.map(item => row(item, item.canOpen ? btn(`open-save:${item.chatId}`, '去那个对话', 'lv-paperbtn') : '')).join('') + '</section>';
}

export function importHint(data, id) {
    const v = buildSavesView(data, id);
    if (!v.offer) return '';
    return `<div class="lv-save-hint">${btn('choose-save', icon('envelope', 17) + '从其他存档沿用', 'lv-link')}`
        + `${btn(`dismiss-save:${v.current}`, '不再提示', 'lv-link')}</div>`;
}

export function chooseSave(ctx, id, refresh) {
    const { data, ui } = ctx;
    const v = buildSavesView(data, id);
    if (!v.offer) return;
    ui.sheet('<h2>从其他存档沿用</h2><p class="lv-note">点开预览最近的消息。沿用后，聊天记录和摘要会复制到这里，之后各自保存。</p>'
        + '<section class="lv-saves">' + v.sources.map(item => row(item, btn(`inherit:${item.chatId}`, '沿用这份记录', 'lv-smallprimary'))).join('')
        + `</section><div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}</div>`, {
        ariaLabel: '从其他存档沿用', wire: (sheet, close) => wire(sheet, {
            inherit: async source => {
                try {
                    await data.inheritSave(id, v.current, source);
                    close(); refresh(); ui.toast('已沿用，原存档保持不变');
                } catch (error) { showError(ctx, error); }
            },
        }),
    });
}
