// 空明手札 · 设置 / 接模型：后台靠谁、能不能看图、出了问题怎么查。选线路、填 key 都在接口页（screens/lines/）。
import { buildSettingsView } from '../../../src/apps/settings-view.js';
import { btn, esc, go, heading, icon } from '../parts.js';
import { ROUTE_NAMES, lineRow, testLine } from './line-check.js';
import { chatStatus, linePointer, visionStatus } from './lines/status.js';
import { showError, sub, sw, wire, withBusy } from './shared.js';

const KIND_TEXT = { ok: '成功', timeout: '超时', cancelled: '已取消', auth: '鉴权失败', ratelimit: '限流', server: '服务端错误', network: '网络错误', empty: '返回为空', rejected: '上游拒绝', unknown_outcome: '结果未知', unconfigured: '未配置', busy: '被占用', budget: '超预算' };
const ROUTE_TEXT = { blueprint: '蓝图', connection: '连接配置', main: '写正文的模型', vision: '识图模型', none: '无可用线路' };
function diagHTML(list = []) {
    if (!list.length) return '<p class="lv-note">近期请求诊断：暂无记录（只记线路、耗时与结果，不存密钥和正文）。</p>';
    const rows = [...list].reverse().slice(0, 8).map(e => {
        const t = new Date(e.at).toTimeString().slice(0, 8);
        const detail = [];
        if (e.message) detail.push(e.message);
        if (e.model) detail.push(`模型 ${e.model}`);
        if (e.inputTokens != null || e.outputTokens != null) detail.push(`输入 ${e.inputTokens ?? '—'} / 输出 ${e.outputTokens ?? '—'} token`);
        const image = e.imageStats;
        if (image?.unsupported) detail.push(`当前线路未启用识图，${image.unsupported} 张使用文字描述`);
        if (image?.captions) detail.push(`转述 ${image.captions} 张图片`);
        if (image?.rejected) detail.push(`线路拒绝 ${image.rejected} 张图片，已改走文字回信`);
        if (image?.count) detail.push(`带图 ${image.count} 张 · 图片请求约 ${Math.ceil(image.wireBytes / 1024)} KiB · 约 ${image.tokens} token`);
        if (image?.failed) detail.push(`${image.failed} 张读取或压缩失败，使用文字描述`);
        if (image?.skipped) detail.push(`${image.skipped} 张超出本轮上限或预算，使用文字描述`);
        if (e.lowReasoning) detail.push('思考强度 低');
        detail.push(`结束原因 ${e.finishReason ?? '—'}`, `推理 ${e.reasoningChars ?? '—'} 字`, `回复 ${e.textChars ?? '—'} 字`);
        if (e.route === 'blueprint') {
            detail.push(e.followWrap ? '包裹交给中心判断' : 'Live 已跳过包裹');
        }
        detail.push(e.maxTokens != null ? `输出上限 ${e.maxTokens}` : e.route === 'blueprint' ? '输出上限跟随中心' : '输出不设上限');
        if (e.lastRole === 'assistant') detail.push(e.followWrap ? '末尾有助手预填，中心可能跳过包裹' : '末尾预填');
        if (e.hint) detail.push(e.hint);
        return `<li class="${e.ok ? '' : 'lv-warning'}">${esc(t)} · ${esc(ROUTE_TEXT[e.route] ?? e.route)} · ${esc(e.purpose)} · ${(e.ms / 1000).toFixed(1)}s · ${esc(KIND_TEXT[e.kind] ?? e.kind)} · ${e.msgCount}条/${e.chars}字${detail.length ? '<br>' + esc(detail.join(' · ')) : ''}</li>`;
    }).join('');
    return `<details class="lv-diag"><summary>近期请求诊断（${list.length}）</summary><ul class="lv-note">${rows}</ul>${btn('clear-diag', '清空记录', 'lv-paperbtn')}</details>`;
}

const option = (value, name, current) => `<option value="${esc(value)}" ${current === value ? 'selected' : ''}>${esc(name)}</option>`;
const routeFields = v => `<label class="lv-field">先用哪个<select name="route" data-setting>${[['blueprint', '蓝图主脑里配好的那个'], ['profile', '只用下面选的酒馆连接配置']].map(([value, name]) => option(value, name, v.api.preferBlueprintSubApi ? 'blueprint' : 'profile')).join('')}</select></label>
    <label class="lv-field">酒馆连接配置<select name="profile" data-setting>${option('', '（不选）', v.api.connectionProfileId || '')}${v.profiles.map(p => option(p.id, p.name, v.api.connectionProfileId)).join('')}</select></label>`;

// 开局半路来接模型：只给线路这几项，返回也只回刚才那一步（开局锁定时别处进不去）。
export function apiDetour(el, ctx, path) {
    const { data, ui } = ctx, step = path.split('/')[2], begin = step === 'begin';
    const back = begin ? 'start' : 'start/' + step;
    const v = buildSettingsView(data);
    const ready = begin ? v.transport.configured : v.transport.backgroundAllowed;
    el.innerHTML = `${heading({ back, title: '接模型', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll lv-story-api">${routeFields(v)}`
        + (begin ? sw('toggle-main', '没接时借用写正文的模型', '只在你发消息时用，会花正文的额度', v.api.allowMainApiFallback) + `<div data-line>${lineRow(ctx, 'settings/api/begin')}</div>`
            : `<p class="${ready ? 'lv-note' : 'lv-warning'}" role="status">${ready ? `接好了 · ${ROUTE_NAMES[v.transport.route]}` : v.profiles.length ? '还没接好' : '酒馆里还没有连接配置'}</p>`)
        + `<div class="lv-story-actions">${go(back, ready ? '接好了，回去' : '先回去', ready ? 'lv-primary' : 'lv-paperbtn')}</div></div>`;
    wire(el, {
        'test-line': (_, button) => testLine(ctx, button),
        'toggle-main': async () => { try { await data.updateSettings({ api: { allowMainApiFallback: !v.api.allowMainApiFallback } }); ui.refresh(); } catch (e) { showError(ctx, e); } },
    }, {
        change: async e => {
            const { name, value } = e.target;
            try {
                await data.updateSettings({ api: name === 'route' ? { preferBlueprintSubApi: value === 'blueprint' } : { connectionProfileId: value || null } });
                ui.refresh();
            } catch (err) { showError(ctx, err); }
        },
    });
}

export function modelSettings(env) {
    const { ctx, v, local, saveSection } = env, { data, ui } = ctx;
    const t = v.transport;
    const timeoutSec = Math.round((t.timeoutMs ?? v.api.requestTimeoutMs ?? 300000) / 1000);
    const showSync = !v.api.preferBlueprintSubApi || v.api.forceConnection || !v.api.followAntiReview || v.api.requestTimeoutMs != null;
    const saveApi = patch => async () => { try { await data.updateSettings({ api: patch }); ui.refresh(); } catch (e) { showError(ctx, e); } };
    const images = v.api.modelImages;
    // 能直接看图的线路也会有看不了的时候，配一个兜底。填 key 在接口页，这里只写现状。
    const visionNow = () => linePointer('vision', '识图助手', visionStatus(data));
    return {
        pages: {
            model: { title: '接模型', note: '没接好时能不能借用正文的模型', html: () => linePointer('chat', t.configured ? '模型接好了' : '还没接模型', chatStatus(data))
                + (local ? '' : sw('toggle-main', '没接时借用写正文的模型', '只在你发消息时用，会花正文的额度；TA 主动来信从不用它', v.api.allowMainApiFallback)
                    + (t.configured ? '' : '<p class="lv-warning" data-transport>还没有接好，发消息会提示未送达。请去接口页选一个</p>')
                    + (!t.backgroundAllowed ? '<p class="lv-note">TA 主动找你、动态和日程要用蓝图主脑或连接配置，现在还没有。</p>' : ''))
                + visionNow()
                + `<div class="lv-options">${go('settings/images', '让 TA 看你发的图', 'lv-paperbtn')}${go('settings/trouble', '回信出问题时', 'lv-paperbtn')}</div>` },
            images: { title: '图片', note: 'TA 看不看得见你发的图，TA 的照片要不要画出来', html: () => (data.draw?.available ? go('draw', `<span><b>生图</b><small>${data.draw.settings().enabled ? '开着，TA 的照片会画出来' : '用 NovelAI 把 TA 的照片画出来'}</small></span>${icon('right', 16)}`, 'lv-setlink') : '') + sw('toggle-model-images', '把图发给模型看', '图片先压小，只在发出的那一轮带上，之后靠文字记着', images.enabled)
                + (images.enabled && !local ? visionNow() : '')
                + (images.enabled ? `<label class="lv-field">你的聊天模型能直接看图吗？
                    <select name="directImageMode">${[['auto', '不确定，自动判断'], ['yes', '能'], ['no', '不能']].map(([value, name]) => option(value, name, images.directMode)).join('')}</select>
                    </label><p class="lv-note">不确定就点「测一下」。看不了时由识图助手转述。</p>${btn('test-chat-vision', '测一下', 'lv-paperbtn')}
                    <form class="lv-inlineform" data-form="model-images"><label>每轮最多几张 <input type="number" name="maxCount" min="1" max="4" required value="${images.maxCount}"></label><label>每张多大（KiB） <input type="number" name="maxKiB" min="32" max="512" required value="${images.maxKiB}"></label><button class="lv-paperbtn">保存</button></form>` : '') },
            trouble: { title: '回信出问题时', note: '超时、空白、报错时来这里查', html: () => sw('toggle-low-reasoning', '让模型少想一会儿', '回得更快。线路报「参数错误」时关掉它', v.api.lowReasoning !== false)
                + (local ? '' : `<label class="lv-field">最多等多久 <output data-timeout>${timeoutSec} 秒</output><input type="range" min="15" max="600" step="5" value="${timeoutSec}" name="timeoutSec" data-setting></label>`
                    + sw('toggle-force-conn', '绕开蓝图主脑，直接用酒馆连接配置', '蓝图那边老超时的时候打开，对比一下是哪边的问题', !!v.api.forceConnection)
                    + sw('toggle-anti-review', '跟随蓝图主脑的防审查设置', '只在用主脑里配好的模型时有效', !!v.api.followAntiReview)
                    + (showSync ? `<div class="lv-note">${btn('sync-blueprint', '全部恢复成跟随蓝图', 'lv-paperbtn')}</div>` : ''))
                + (v.developerMode ? sub('找人帮忙看') + `<p class="lv-note">复制一份诊断信息发给作者。里面只有版本、开关、数量和报错类别，没有聊天、人设、名字和密钥。</p>${btn('copy-diag', '复制诊断信息', 'lv-paperbtn')}` : '')
                + (data.updates ? sub('版本') + `<p class="lv-note">现在是 ${esc(data.updates.state().version)}${data.updates.state().newer ? `，有新版 ${esc(data.updates.state().newer)}` : ''}</p>${data.updates.state().newer ? btn('update-run', '更新', 'lv-primary') : btn('update-check', '检查更新', 'lv-paperbtn')}` : '')
                + (v.developerMode ? sub('最近几次请求') + diagHTML(v.diagnostics) : '') },
        },
        handlers: {
            'toggle-main': saveApi({ allowMainApiFallback: !v.api.allowMainApiFallback }),
            'toggle-force-conn': saveApi({ forceConnection: !v.api.forceConnection }),
            'toggle-anti-review': saveApi({ followAntiReview: !v.api.followAntiReview }),
            'toggle-low-reasoning': saveApi({ lowReasoning: v.api.lowReasoning === false }),
            'sync-blueprint': async () => {
                try {
                    await data.updateSettings({ api: { preferBlueprintSubApi: true, forceConnection: false, followAntiReview: true, requestTimeoutMs: null } });
                    ui.refresh();
                    ui.toast(data.getTransportStatus().route === 'blueprint' ? '已改用主脑里配好的模型' : '已改好，不过主脑里还没配好模型');
                } catch (e) { showError(ctx, e); }
            },
            'copy-diag': () => {
                const text = data.diagnostics.text();
                ui.sheet(`<h2>诊断信息</h2><p class="lv-note">发出去之前可以先看一眼。</p><textarea readonly rows="12" class="lv-textarea" aria-label="诊断信息">${esc(text)}</textarea><div class="lv-sheetactions">${btn('close', '关闭', 'lv-paperbtn')}${btn('copy', '复制', 'lv-primary')}</div>`, {
                    ariaLabel: '诊断信息', wire: sheet => wire(sheet, { copy: async () => {
                        const field = sheet.querySelector('textarea');
                        // 局域网地址没有剪贴板接口，退回老办法
                        try { await globalThis.navigator.clipboard.writeText(text); }
                        catch { field.focus(); field.select(); if (!field.ownerDocument.execCommand('copy')) return ui.toast('浏览器不让复制，请长按文字自己复制'); }
                        ui.toast('已复制');
                    } }),
                });
            },
            'update-check': async () => {
                try {
                    const next = await withBusy(ctx, '正在检查…', () => data.updates.check({ force: true }));
                    if (next) data.updates.tell();
                    ui.refresh();
                    ui.toast(next ? `有新版 ${next}` : '已经是最新版');
                } catch (e) { showError(ctx, e); }
            },
            'update-run': async () => {
                try {
                    await withBusy(ctx, '正在更新…', async () => { await data.save?.flush(); await data.updates.run(); });
                    globalThis.location.reload();
                } catch (e) { showError(ctx, e); }
            },
            'clear-diag': () => { data.clearTransportDiagnostics?.(); ui.refresh(); },
            'toggle-model-images': () => saveSection({ api: { modelImages: { enabled: !images.enabled } } }),
            'vision-settings': () => ui.navigate('settings/lines/vision'),
            'test-chat-vision': async (_arg, button) => {
                button.disabled = true;
                try { ui.toast((await withBusy(ctx, '正在测试能不能看图…', () => data.testChatVision())).message); }
                catch (e) { showError(ctx, e); }
                finally { button.disabled = false; }
            },
        },
        change: {
            directImageMode: value => data.updateSettings({ api: { modelImages: { directMode: value } } }),
            timeoutSec: value => data.updateSettings({ api: { requestTimeoutMs: Number(value) * 1000 } }),
        },
        submit: { 'model-images': form => saveSection({ api: { modelImages: { maxCount: form.maxCount.valueAsNumber, maxKiB: form.maxKiB.valueAsNumber } } }) },
    };
}
