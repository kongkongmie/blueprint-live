import { shownName } from '../../../../src/apps/kit.js';
import { btn, esc } from '../../parts.js';
import { showError, sw, wire } from '../shared.js';

export function openCreatePhoneContactSheet(ctx, { onCreated } = {}) {
    const { data, ui } = ctx;
    let tab = 'create';
    const form = { name: '', remark: '', persona: '', chatVoice: '', worldMode: 'co_world', routineEnabled: !!data.getLifeWorld?.()?.routineEnabled, city: '', bundle: '' };

    const syncFrom = root => {
        for (const k of ['name', 'remark', 'persona', 'chatVoice', 'worldMode', 'city', 'bundle']) {
            const node = root?.querySelector?.(`[name="${k}"]`);
            if (node && typeof node.value === 'string' && ('tagName' in node || node.value !== '')) form[k] = node.value;
        }
    };

    let shut; // 切页签会重画，建好后收起最新那张
    const paint = () => {
        const tabs = `<div class="lv-options">${btn('tab:create', '新建好友', tab === 'create' ? 'lv-choice lv-selected' : 'lv-choice')}${btn('tab:import', '导入 JSON', tab === 'import' ? 'lv-choice lv-selected' : 'lv-choice')}</div>`;
        const body = tab === 'create'
            ? data.capabilities?.localTools ? '<p class="lv-note">人设可以以后再补。</p>' : `<p class="lv-note">纯手机好友不依赖酒馆角色卡、不进任何正文，可随时在人设里写详细设定（不设字数上限）。</p>`
                + `<form class="lv-formstack" data-form="create-phone">`
                + `<label class="lv-field">名字<input name="name" maxlength="24" required value="${esc(form.name)}" placeholder="给 TA 起个名字"></label>`
                + `<label class="lv-field">昵称（可选）<input name="remark" maxlength="24" value="${esc(form.remark)}" placeholder="手机里就这么称呼 TA，TA 不知道"></label>`
                + `<label class="lv-field">手机人设（不限字数）<textarea name="persona" rows="4" class="lv-textarea" placeholder="性格、背景、经历、和你的关系…">${esc(form.persona)}</textarea></label>`
                + `<label class="lv-field">网聊口吻（不限字数）<textarea name="chatVoice" rows="2" class="lv-textarea" placeholder="平时发消息怎么说话？例如：短句多、爱用波浪号、很少发语音…">${esc(form.chatVoice)}</textarea></label>`
                + `<label class="lv-field">TA 的时间<select name="worldMode"><option value="co_world" ${form.worldMode === 'co_world' ? 'selected' : ''}>跟现实同步（时刻与天气和你一样）</option><option value="parallel" ${form.worldMode === 'parallel' ? 'selected' : ''}>自定义时间（不混入现实天气）</option></select></label>`
                + sw('toggle-routine', '让 TA 主动来找我', 'TA 有自己的作息，想起你就发消息', form.routineEnabled)
                + `<label class="lv-field">所在城市（可选）<input name="city" maxlength="40" value="${esc(form.city)}" placeholder="例如：杭州、京都"></label>`
                + `<div class="lv-sheetactions">${btn('close', '取消')}<button class="lv-primary">创建好友</button></div>`
                + `</form>`
            : `<p class="lv-note">粘贴导出的手机好友 JSON（<code>blueprint-live-phone-contact</code>），将导入为新好友。</p>`
                + `<form class="lv-formstack" data-form="import-phone">`
                + `<label class="lv-field">好友 JSON<textarea name="bundle" rows="7" class="lv-textarea" placeholder="{&quot;kind&quot;:&quot;blueprint-live-phone-contact&quot;,...}">${esc(form.bundle)}</textarea></label>`
                + `<div class="lv-sheetactions">${btn('close', '取消')}<button class="lv-primary">导入好友</button></div>`
                + `</form>`;

        ui.sheet(`<h2>新建手机好友</h2>${tabs}${body}`, {
            ariaLabel: '新建手机好友',
            wire: (s, close) => (shut = close, wire(s, {
                tab: next => { syncFrom(s); tab = next; paint(); },
                'toggle-routine': () => { syncFrom(s); form.routineEnabled = !form.routineEnabled; paint(); },
            }, {
                input: e => { if (e.target?.name && e.target.name in form) form[e.target.name] = e.target.value; },
                change: e => { if (e.target?.name === 'worldMode') form.worldMode = e.target.value; },
                submit: async e => {
                    const kind = e.target?.dataset?.form;
                    const elMap = e.target?.elements ?? {};
                    try {
                        if (kind === 'import-phone') {
                            const raw = String(elMap.bundle?.value ?? form.bundle ?? '').trim();
                            if (!raw) { showError(ctx, '请先粘贴 JSON'); return; }
                            let obj;
                            try { obj = JSON.parse(raw); } catch { showError(ctx, 'JSON 格式有误，请检查括号与引号'); return; }
                            const created = await data.importPhoneContact(obj);
                            ui.toast(`已导入好友 ${shownName(created)}`);
                            shut();
                            onCreated?.(created);
                            return;
                        }
                        const routine = form.routineEnabled;
                        const created = await data.createPhoneContact({
                            name: elMap.name?.value ?? form.name,
                            remark: elMap.remark?.value ?? form.remark,
                            persona: elMap.persona?.value ?? form.persona,
                            chatVoice: elMap.chatVoice?.value ?? form.chatVoice,
                            worldMode: elMap.worldMode?.value ?? form.worldMode,
                            routineEnabled: routine,
                            city: elMap.city?.value ?? form.city,
                        });
                        ui.toast(`已新建手机好友 ${shownName(created)}`);
                        shut();
                        onCreated?.(created);
                    } catch (err) { showError(ctx, err); }
                },
            })),
        });
    };
    paint();
}

export function showPhoneContactExport(ctx, contactId, paint) {
    const { data, ui } = ctx;
    try {
        const bundle = data.exportPhoneContact(contactId);
        const json = JSON.stringify(bundle, null, 2);
        ui.sheet(
            `<h2>导出手机好友 JSON</h2>`
            + `<p class="lv-note">仅包含人设、网聊口吻、时间设定与城市，不包含聊天记录和约定。</p>`
            + `<textarea readonly rows="8" class="lv-textarea" data-export-json>${esc(json)}</textarea>`
            + `<div class="lv-sheetactions">${btn('back-profile', '返回档案')}${btn('copy-json', '复制 JSON', 'lv-paperbtn')}${btn('close', '关闭', 'lv-primary')}</div>`,
            {
                ariaLabel: '导出手机好友',
                wire: s => wire(s, {
                    'back-profile': () => paint(),
                    'copy-json': async () => {
                        try {
                            const clip = globalThis.navigator?.clipboard;
                            if (clip?.writeText) { await clip.writeText(json); ui.toast('已复制好友 JSON'); }
                            else ui.toast('请长按或全选文本框复制 JSON');
                        } catch { ui.toast('请全选文本框手动复制 JSON'); }
                    },
                }),
            },
        );
    } catch (err) { showError(ctx, err); }
}
