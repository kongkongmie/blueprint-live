// 空明手札 · 设置 / 高级里的「存档与备份」和「用量」。
import { btn, esc } from '../parts.js';
import { showError, sub, wire } from './shared.js';
import { imageCleanupSettings, paintBackupWarning } from './image-cleanup.js';

const two = n => String(n).padStart(2, '0');
const when = at => { const d = new Date(at); return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${two(d.getHours())}:${two(d.getMinutes())}`; };
const sizeText = n => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
const full = n => Number(n).toLocaleString('en-US');

const backupLabel = item => {
    const names = { daily: '每日备份', upgrade: '版本切换前', conflict: '设备冲突', restore: '恢复前', legacy: '旧备份' };
    return (Array.isArray(item.reasons) ? item.reasons : []).filter(reason => Object.hasOwn(names, reason)).map(reason => names[reason]).join(' · ') || (item.clash ? names.conflict : names.legacy);
};

function savePage(data) {
    const s = data.save.status();
    const state = s.frozen ? `<p class="lv-warning">${esc(s.error)}</p>`
        : s.error ? `<p class="lv-warning">刚才没写进去，会自动重试：${esc(s.error)}</p>`
        : `<p class="lv-note">存在酒馆的用户文件里，约 ${sizeText(s.size)}。${s.at ? `上次保存：${when(s.at)}` : '还没有保存过'}</p>`;
    const past = s.past.map(item => `<div class="lv-packrow"><div><b>${when(item.at)}</b><small>${esc(backupLabel(item))} · ${esc(item.app || '旧')} 版</small></div>${btn('save-restore:' + item.id, '换回这份', 'lv-paperbtn')}</div>`).join('');
    return state
        + sub('整机导出') + `<p class="lv-note">手机全局资料、人生、主脑、卡库及设置装进一个文件。同层楼层互动、开局资料随酒馆聊天存储，需要另行备份酒馆聊天及元数据。密钥、锁屏密码和开发者模式不会带走。</p>
            <label class="lv-check"><input type="checkbox" name="saveImages" checked><span><b>连图片一起</b><small>文件会大一些，换设备时头像和照片都在</small></span></label>${btn('save-export', '导出整机', 'lv-primary')}
            <p class="lv-warning" data-backup-warning hidden></p><p class="lv-note">写在正文楼层里的手机聊天属于那份正文，换酒馆时要连酒馆聊天一起搬。</p>`
        + sub('整机导入') + `<label class="lv-btn lv-paperbtn">选择备份文件<input type="file" name="saveImport" accept=".json,application/json" class="lv-filepick"></label>`
        + sub('自动备份') + `<p class="lv-note">内测请勿在两台设备同时操作手机，切换设备前先关闭另一端并等待保存。</p><p class="lv-note">跨日第一次有变动的保存前，留住上一保存日的整机存档，最近 7 个有保存的日期各一份。版本切换、设备冲突、手动恢复前的备份各另留 5 份。关闭手机或没有改动时不会生成空备份。</p><div class="lv-packlist">${past || '<p class="lv-note">还没有，跨日保存有变动时会自动留下前一份。</p>'}</div>`
        + sub('从头开始') + `<p class="lv-note">把这部手机清空，回到刚装好的样子。</p>${btn('save-wipe', '清空整部手机', 'lv-paperbtn')}`;
}

function usageBlock(title, sum) {
    if (!sum.count) return `${sub(title)}<p class="lv-note">没有发过请求。</p>`;
    const all = sum.input + sum.output || 1, about = sum.exact ? '' : '约 ';
    return `${sub(title)}<p class="lv-roundtotal"><span><small>发出去</small><b>${about}${full(sum.input)}</b></span><span><small>回过来</small><b>${about}${full(sum.output)}</b></span><i>${sum.count} 次</i></p>
        <ul class="lv-roundparts lv-usage">${sum.groups.map(row => `<li><span>${esc(row.title)}<small>${row.count} 次</small></span><i aria-hidden="true"><u style="width:${Math.max(1, Math.round((row.input + row.output) / all * 100))}%"></u></i><b>${full(row.input + row.output)}</b></li>`).join('')}</ul>`;
}

const CAPS = [[0, '不限'], [6000, '6,000'], [10000, '10,000'], [15000, '15,000'], [20000, '20,000'], [30000, '30,000']];
function usagePage(data, rules) {
    const { today, week, month } = data.usage.summary(), now = rules.sendBudget ?? 0;
    const caps = CAPS.some(([n]) => n === now) ? CAPS : [...CAPS, [now, full(now)]];
    return `<label class="lv-field">每次最多带多少 token<select name="sendBudget" data-setting>${caps.map(([n, text]) => `<option value="${n}" ${n === now ? 'selected' : ''}>${text}</option>`).join('')}</select></label>
        <p class="lv-note">超过时从最旧的聊天减起，再减小结和正文。人设一直带着，所以人设很长时仍可能超出。</p>`
        + usageBlock('今天', today) + usageBlock('最近 7 天', week) + usageBlock('最近 30 天', month)
        + `<p class="lv-note">${month.exact ? '' : '线路没报用量的那些，是按字数估的。'}酒馆主线路写的正文不算在内。花多少钱要看你的线路怎么计价。</p>`;
}

export function saveSettings(env) {
    const { ctx, v, el, refreshInPlace } = env, { data, ui } = ctx;
    const images = imageCleanupSettings(ctx);
    let working = false;
    const run = async (text, task) => {
        if (working) return;
        working = true;
        const done = ui.busy(text);
        try { await task(); } catch (error) { showError(ctx, error); } finally { working = false; done(); }
    };
    const preview = async file => {
        let json, info;
        try { json = await file.text(); info = data.backup.preview(json); } catch (error) { return showError(ctx, error); }
        const bring = mode => run('正在导入…', async () => {
            await data.backup.import(json, { mode, confirm: true });
            await data.save?.flush();
            ui.closeSheet();
            ui.navigate('home');
            ui.toast('备份已导入');
        });
        ui.sheet(`<h2>导入这份备份？</h2><p>${info.lives.length} 段人生 · ${full(info.messages)} 条消息 · ${info.cards} 张卡${info.brain ? ' · 含主脑' : ''}</p>
            ${info.lives.length ? `<p class="lv-note">${esc(info.lives.join('、'))}</p>` : ''}${info.missingImages ? `<p class="lv-warning">导出时有 ${info.missingImages} 张图没取到。</p>` : ''}
            <div class="lv-setpick">${btn('bring:copy', '<b>另存一份</b><small>添进人生列表，现在的都不动</small>')}${btn('bring:replace', `<b>整机换成这份</b><small>现在的全部换掉${info.settings ? '，设置也换' : ''}</small>`)}</div>
            <div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}</div>`, {
            ariaLabel: '导入整机备份',
            wire: sheet => wire(sheet, {
                bring: mode => (mode === 'copy' ? bring(mode) : ui.sheet(`<h2>整机换成这份？</h2><p>现在手机里的人生、主脑和卡库会替换。同层楼层互动与开局资料不会随整机恢复，请另行恢复对应的酒馆聊天及元数据。建议先导出一份现在的。</p><div class="lv-sheetactions">${btn('close', '先不换', 'lv-paperbtn')}${btn('sure', '换掉', 'lv-primary')}</div>`, {
                    ariaLabel: '确认整机替换', wire: next => wire(next, { sure: () => bring('replace') }),
                })),
            }),
        });
    };
    return {
        pages: {
            ...(data.save && { save: { title: '存档与备份', note: '整机导出、导入，找回前几天的存档', html: () => { paintBackupWarning(data, el); return savePage(data) + images.html(); } } }),
            usage: { title: '用量', note: '每天发了多少 token，每次最多带多少', html: () => usagePage(data, v.rules) },
        },
        handlers: {
            'image-cleanup': images.open,
            'save-export': () => run('正在打包…', async () => {
                const json = await data.backup.export({ images: el.querySelector('[name=saveImages]')?.checked !== false });
                const d = new Date();
                ui.download(`蓝图Live-整机-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}.json`, json);
                const { missingImages } = data.backup.preview(json);
                ui.toast(missingImages ? `已导出，有 ${missingImages} 张图没取到` : '已导出，去下载里找');
            }),
            'save-wipe': () => ui.sheet(`<h2>清空整部手机？</h2><p>人生、聊天、主脑、角色卡、设置和自动备份都会删掉，找不回来。想留就先导出一份。</p><p class="lv-note">写在正文楼层里的手机聊天、酒馆里的专属聊天和 NovelAI 的 key 不动。</p><div class="lv-sheetactions">${btn('close', '先不清', 'lv-paperbtn')}${btn('sure', '全部清空', 'lv-primary')}</div>`, {
                ariaLabel: '确认清空', wire: sheet => wire(sheet, { sure: () => run('正在清空…', async () => {
                    await data.save.wipe({ confirm: true });
                    el.ownerDocument.defaultView.location.reload();
                }) }),
            }),
            'save-restore': id => ui.sheet(`<h2>换回这份存档？</h2><p>现在的这份也会留进自动备份，想反悔还能换回来。</p><div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}${btn('sure', '换回', 'lv-primary')}</div>`, {
                ariaLabel: '确认换回', wire: sheet => wire(sheet, { sure: () => run('正在换回…', async () => {
                    await data.save.restore(id);
                    ui.closeSheet();
                    refreshInPlace();
                }) }),
            }),
        },
        input: {},
        change: {
            saveImport: () => {
                const field = el.querySelector('[name=saveImport]'), file = field.files?.[0];
                if (file) return preview(file).finally(() => { field.value = ''; });
            },
            sendBudget: value => data.updateSettings({ rules: { sendBudget: Number(value) } }),
        },
        submit: {},
    };
}
