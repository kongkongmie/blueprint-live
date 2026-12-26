import { btn, esc } from '../parts.js';
import { sub, wire } from './shared.js';
import { BACKUP_WARNING } from '../../../src/apps/kit.js';

const sizeText = bytes => bytes < 1024 ? `${bytes} 字节`
    : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
const actions = content => `<div class="lv-sheetactions">${content}</div>`;
const title = '清理没人用的图';

export function paintBackupWarning(data, el) {
    queueMicrotask(() => {
        const note = el.querySelector('[data-backup-warning]');
        if (!note || !data.backup.nearLimit || data.isEnabled?.() === false) return;
        void data.backup.nearLimit().then(warn => {
            if (note.isConnected && warn) {
                note.textContent = BACKUP_WARNING;
                note.hidden = false;
            }
        }).catch(() => {});
    });
}

export function imageCleanupSettings({ data, ui }) {
    const cleanup = data.imageCleanup;
    const show = (text, buttons, handlers) => ui.sheet(`<h2>${title}</h2>${text}${actions(buttons)}`, {
        ariaLabel: title, wire: sheet => wire(sheet, handlers),
    });
    const done = btn('close', '知道了', 'lv-paperbtn');
    const cancel = btn('close', '取消', 'lv-paperbtn');
    const close = () => ui.closeSheet();
    const finish = text => show(`<p>${esc(text)}</p>`, done, { close });
    return {
        html: () => cleanup ? sub('图片') + btn('image-cleanup', title, 'lv-paperbtn') : '',
        open() {
            const start = show('<p>手头有尚未导入的旧备份，可以选来一起检查。</p><label class="lv-btn lv-paperbtn">选择旧备份<input type="file" accept=".json,application/json" multiple class="lv-filepick"></label><p class="lv-note" data-selected></p>',
                cancel + btn('scan', '扫描', 'lv-primary'), { close, scan: async () => {
                    const backups = [...start.querySelector('input').files];
                    const progress = show('<p>正在检查存档和图片…</p>', cancel, { close });
                    if (!progress) return;
                    try {
                        const { count, bytes, uncertain } = await cleanup.scan({ backups, cancelled: () => !progress.isConnected });
                        if (!progress.isConnected) return;
                        const kept = uncertain ? `<p class="lv-note">有 ${uncertain} 张可能属于别的聊天或归属不明，没动。</p>` : '';
                        show(`<p>${count ? `可以清理 ${count} 张，共 ${sizeText(bytes)}。` : '没有找到可以清理的图片。'}</p>${kept}`,
                            count ? cancel + btn('remove', `删除 ${count} 张`, 'lv-primary') : done,
                            { close, remove: async () => {
                                let stopped = false;
                                const deleting = show('<p>正在复查并清理图片…</p>', btn('stop', '停止清理', 'lv-paperbtn'), {
                                    stop: (_, button) => { stopped = true; button.disabled = true; },
                                });
                                if (!deleting) return;
                                try {
                                    const result = await cleanup.remove({ confirm: true, cancelled: () => stopped || !deleting.isConnected });
                                    const message = `已删除 ${result.deleted} 张。${result.remaining ? `剩下 ${result.remaining} 张保留。` : ''}${result.cancelled ? '已停止。' : result.error}`;
                                    if (deleting.isConnected) finish(message); else ui.toast(message);
                                } catch (error) {
                                    if (deleting.isConnected) finish(error.message);
                                }
                            } });
                    } catch (error) { if (progress.isConnected) finish(error.message); }
                } });
            if (start) start.onchange = event => {
                start.querySelector('[data-selected]').textContent = `已选 ${event.target.files.length} 份备份`;
            };
        },
    };
}
