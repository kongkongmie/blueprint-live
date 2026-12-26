import { shownName } from '../../../../src/apps/kit.js';
import { buildStickerCatalog } from '../../../../src/apps/stickers-view.js';
import { btn, esc } from '../../parts.js';
import { showError, wire } from '../shared.js';

export function openContactStickerPacksSheet(ctx, contactId, { onBack, onUpdated } = {}) {
    const { data, ui } = ctx;
    const contact = data.getContact(contactId);
    if (!contact) return;

    const paint = () => {
        const c = data.getContact(contactId) ?? contact;
        const cat = buildStickerCatalog(data, contactId);
        const list = cat.contactPacks ?? [];
        const enabledIds = list.filter(p => p.enabled).map(p => p.id);
        const rows = list.map(p => {
            const pos = enabledIds.indexOf(p.id);
            const moveBtns = p.enabled
                ? `${pos > 0 ? btn(`cs-up:${p.id}`, '↑', 'lv-paperbtn', '上移') : ''}${pos < enabledIds.length - 1 ? btn(`cs-down:${p.id}`, '↓', 'lv-paperbtn', '下移') : ''}`
                : '';
            return `<div class="lv-packrow"><div><b>${esc(p.name)}</b><small>${p.count} 个${p.builtin ? ' · 内置' : ' · 自装'}${p.enabled ? '' : ' · 未启用'}</small></div><div class="lv-options">${moveBtns}${btn(`cs-toggle:${p.id}`, p.enabled ? '停用' : '启用', p.enabled ? 'lv-paperbtn' : 'lv-smallprimary')}</div></div>`;
        }).join('');

        ui.sheet(
            `<h2>${esc(shownName(c))} · 表情包</h2>`
            + `<p class="lv-note">${cat.contactCustom ? '当前使用此人专属顺序；同名表情按从上到下第一个匹配。' : '当前跟随全局表情包顺序；点任意停用或排序将转为专属配置。'}</p>`
            + `${cat.contactCustom ? `<div class="lv-options">${btn('reset-global', '恢复跟随全局', 'lv-paperbtn')}</div>` : ''}`
            + `<div class="lv-packlist">${rows}</div>`
            + `<div class="lv-sheetactions">${onBack ? btn('back', '返回', 'lv-paperbtn') : ''}${btn('close', '完成', 'lv-primary')}</div>`,
            {
                ariaLabel: '联系人表情包管理',
                wire: s => wire(s, {
                    back: () => onBack?.(),
                    'reset-global': async () => {
                        try {
                            await data.setContactStickerPacks(contactId, null);
                            ui.toast('已恢复跟随全局表情包顺序');
                            onUpdated?.();
                            paint();
                        } catch (e) { showError(ctx, e); }
                    },
                    'cs-toggle': async pid => {
                        try {
                            const next = enabledIds.includes(pid)
                                ? enabledIds.filter(x => x !== pid)
                                : [...enabledIds, pid];
                            await data.setContactStickerPacks(contactId, next);
                            onUpdated?.();
                            paint();
                        } catch (e) { showError(ctx, e); }
                    },
                    'cs-up': async pid => {
                        const i = enabledIds.indexOf(pid);
                        if (i <= 0) return;
                        const next = [...enabledIds];
                        [next[i - 1], next[i]] = [next[i], next[i - 1]];
                        try { await data.setContactStickerPacks(contactId, next); onUpdated?.(); paint(); } catch (e) { showError(ctx, e); }
                    },
                    'cs-down': async pid => {
                        const i = enabledIds.indexOf(pid);
                        if (i < 0 || i >= enabledIds.length - 1) return;
                        const next = [...enabledIds];
                        [next[i], next[i + 1]] = [next[i + 1], next[i]];
                        try { await data.setContactStickerPacks(contactId, next); onUpdated?.(); paint(); } catch (e) { showError(ctx, e); }
                    },
                }),
            },
        );
    };
    paint();
}
