// 开发者模式：技术入口集中放在一页，普通玩家不显示任何请求全文或调试计数。
import { openWorkshop } from './prompt-workshop.js';
import { openPlot } from './plot.js';
import { btn, esc, go, icon } from '../parts.js';
import { sub, sw, wire } from './shared.js';

export function developerSettings({ ctx, v, el, saveSection }) {
    const { data, ui } = ctx;
    const link = (path, title, note) => go(path, `<span><b>${title}</b><small>${note}</small></span>${icon('right', 16)}`, 'lv-setlink');
    const on = v.developerMode;
    return {
        pages: {
            developer: {
                title: '开发者模式',
                note: on ? '已开启 · 请求记录、注入检查、提示词自定义' : '未开启 · 仅在需要调试时打开',
                html: () => sw('toggle-developer', '开发者模式', '默认关闭。关闭后清空请求全文，不影响原有提示词和故事。', on)
                    + (on ? '<p class="lv-note">以下内容供本机开发、排障使用。请求全文可能含剧情隐私，不随存档和备份保存。</p>'
                        + sub('请求与注入')
                        + link('request-log', '最近发出的请求', '真实发送顺序、模型原话、线路及用量')
                        + link('prompt-layout', '发送顺序与记忆', '按场景试拼、检查词条及省略原因')
                        + sub('提示词自定义')
                        + (data.plotMemory?.() ? btn('plot-prompts','同层摘要提示词','lv-paperbtn') : '')
                        + btn('manage-prompts', `提示词后台（${v.prompts.totalCount} 条 · 已改 ${v.prompts.overriddenCount} 条）`, 'lv-primary')
                        + sub('诊断')
                        + btn('developer-diagnostics', '查看存储和错误诊断', 'lv-paperbtn')
                        + link('settings/trouble', '请求诊断与排障', '上游耗时、返回状态及结束原因')
                        + '<p class="lv-note">同层互动下方的技术计数、角色提示词预览和小本本检索详情也仅在开启时显示。全局用量账本、记忆编辑和存档恢复不受影响。</p>'
                        : '<p class="lv-note">开启后才会出现开发工具。普通聊天、角色、记忆容量、备份与恢复仍正常工作。</p>'),
            },
        },
        handlers: {
            'toggle-developer': () => saveSection({ developerMode: !on }),
            'plot-prompts': () => { if (data.getSettings().developerMode === true) openPlot(ctx, 'rules'); },
            'manage-prompts': () => { if (data.getSettings().developerMode === true) openWorkshop(el, ctx); },
            'developer-diagnostics': () => {
                if (data.getSettings().developerMode !== true) return;
                const text = data.diagnostics.text();
                const where = data.context?.get?.() ?? {};
                const save = data.save?.status?.();
                const slot = where.lifeId ?? where.chatId ?? '未载入';
                const local = `当前存档：${slot} · 数据版本 ${data.getSettings().schemaVersion ?? '未知'}${where.floorIndex == null ? '' : ` · 楼层 ${where.floorIndex + 1} · 候选 ${where.swipeId ?? '—'}`}`;
                ui.sheet(`<h2>存储和错误诊断</h2><p class="lv-note">${esc(local)}${save ? `<br>整机约 ${Math.ceil(save.size / 1024)} KiB · ${save.past.length} 份备份${save.frozen ? ' · 存档已锁定' : ''}` : ''}。当前标识仅本机查看，不随诊断复制。</p><p class="lv-note">只显示安全的版本、存储、备份状态和错误类别；不包含密钥和剧情原文。</p><textarea readonly rows="14" class="lv-textarea" aria-label="存储和错误诊断">${esc(text)}</textarea><div class="lv-sheetactions">${btn('copy','复制','lv-paperbtn')}${btn('close','关闭','lv-primary')}</div>`, {
                    ariaLabel: '存储和错误诊断', wire: sheet => wire(sheet, { copy: async () => {
                        const field = sheet.querySelector('textarea');
                        try { await globalThis.navigator.clipboard.writeText(text); }
                        catch { field.focus(); field.select(); if (!field.ownerDocument.execCommand('copy')) return ui.toast('请手动复制'); }
                        ui.toast('已复制');
                    } }),
                });
            },
        },
    };
}
