// 接口页 · 识图：可以存好几条，点哪条用哪条。独立网页版的识图线路在手札里。
import { VISION_PRESETS, visionSettings } from '../../../../src/apps/settings-view.js';
import { btn, esc } from '../../parts.js';
import { showError, wire, withBusy } from '../shared.js';
import { bookButton, foot, pickList, pickRow, section, sure } from './parts.js';
import { visionStatus } from './status.js';

// 只引导国内站；国际站 z.ai 的 key 在这里用不了。
const outside = (url, text) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`;
const ZHIPU_STEPS = `<ol class="lv-note lv-keysteps"><li>打开 ${outside('https://open.bigmodel.cn/', '智谱开放平台 open.bigmodel.cn')}，点右上角「注册 / 登录」，按提示注册。</li>
    <li>登录后打开 ${outside('https://bigmodel.cn/usercenter/proj-mgmt/apikeys', 'API Keys 页面')}，新建一个 key 并复制。要「标准 API」的，不要选套餐的。</li>
    <li>粘贴到上面，点「保存并测试」。</li></ol><p class="lv-note">要用国内站。国际站 z.ai 的 key 在这里不能用。</p>`;
const host = url => { try { return new URL(url).host; } catch { return ''; } };
const option = (value, name, now) => `<option value="${esc(value)}" ${value === now ? 'selected' : ''}>${esc(name)}</option>`;

function zhipuSheet(ctx, done) {
    const { data, ui } = ctx;
    ui.sheet('<h2>配免费的智谱</h2><p class="lv-note">图片先由智谱认成文字，再交给 TA。</p><form class="lv-formstack" data-form="zhipu">'
        + '<label class="lv-field">智谱 API Key<input type="password" name="zhipuKey" autocomplete="new-password" placeholder="粘贴到这里"></label>'
        + ZHIPU_STEPS + '<p class="lv-note" data-zhipu-result role="status" aria-live="polite"></p>'
        + `<div class="lv-sheetactions">${btn('close', '关上', 'lv-link')}<button class="lv-primary">保存并测试</button></div></form>`, {
        ariaLabel: '配智谱', wire: sheet => wire(sheet, {}, { submit: async event => {
            const form = event.target, out = form.querySelector('[data-zhipu-result]'), button = form.querySelector('.lv-primary');
            if (button.disabled) return;
            const key = new FormData(form).get('zhipuKey');
            form.reset();
            button.disabled = true;
            out.textContent = '正在保存并测试…';
            try { out.textContent = (await data.setupZhipuVision(key)).message; done(); }
            catch (error) { out.textContent = error?.message ?? '保存失败'; }
            finally { button.disabled = false; }
        } }),
    });
}

function editSheet(ctx, line, done) {
    const { data, ui } = ctx, api = data.getSettings().api, profiles = data.listConnectionProfiles();
    const shown = line ?? { mode: 'endpoint', name: '', url: '', model: '', backupModel: '', profileId: '', hasKey: false };
    ui.sheet(`<h2>${line ? '改识图线路' : '加一条识图线路'}</h2><form class="lv-formstack" data-form="vision">`
        + `<label class="lv-field">名字<input name="name" maxlength="40" autocomplete="off" value="${esc(shown.name === shown.model ? '' : shown.name)}" placeholder="不填就用模型名"></label>`
        + `<label class="lv-field">走哪条路<select name="mode">${option('endpoint', '独立 OpenAI 兼容端点', shown.mode)}${option('profile', '酒馆连接配置', shown.mode)}</select></label>`
        + `<div data-vision="profile" ${shown.mode === 'profile' ? '' : 'hidden'}><label class="lv-field">连接配置<select name="profileId"><option value="">选择视觉模型配置</option>${profiles.map(p => option(p.id, p.name, shown.profileId)).join('')}</select></label></div>`
        + `<div data-vision="endpoint" ${shown.mode === 'endpoint' ? '' : 'hidden'}>
            <label class="lv-field">填入模板<select name="template"><option value="">选择模板</option>${VISION_PRESETS.map((p, i) => `<option value="${i}">${esc(p.name)}</option>`).join('')}</select></label>
            <label class="lv-field">接口地址<input type="url" name="url" value="${esc(shown.url)}" autocomplete="off"></label>
            <label class="lv-field">模型名<input name="model" value="${esc(shown.model)}" autocomplete="off"></label>
            <label class="lv-field">API 密钥<input type="password" name="key" autocomplete="new-password" placeholder="${shown.hasKey ? '已保存 · 留空保留' : '本机无密钥服务可留空'}"></label>
            ${shown.hasKey ? '<label class="lv-drawcheck"><input type="checkbox" name="clearKey"><span>清除已保存的密钥</span></label>' : ''}
            <p class="lv-note">换了地址，原来的密钥不会带过去。独立端点须允许酒馆页面跨域访问。</p></div>`
        + `<label class="lv-field">备用模型（可留空）<input name="backupModel" value="${esc(shown.backupModel)}" autocomplete="off"></label>`
        + (api.modelImages.enabled ? '' : '<label class="lv-drawcheck"><input type="checkbox" name="enableImages" checked><span>同时开启「发图给模型看」</span></label>')
        + `<div class="lv-sheetactions">${line ? btn('remove', '删掉', 'lv-link') : btn('close', '取消', 'lv-link')}<button class="lv-primary">保存</button></div></form>`, {
        ariaLabel: line ? '改识图线路' : '加识图线路', wire: (sheet, close) => wire(sheet, {
            remove: async (_, button) => {
                if (!sure(button)) return;
                button.disabled = true;
                try { await data.visionLines.remove(line.id, { confirm: true }); close(); done(); }
                catch (error) { button.disabled = false; showError(ctx, error); }
            },
        }, {
            change: ({ target }) => {
                const form = target.form;
                if (target.name === 'mode') for (const field of form.querySelectorAll('[data-vision]')) field.hidden = field.dataset.vision !== target.value;
                if (target.name === 'template' && target.value !== '') {
                    const template = VISION_PRESETS[Number(target.value)];
                    form.elements.url.value = template.url;
                    form.elements.model.value = template.model;
                    form.elements.backupModel.value = template.backupModel ?? '';
                    form.elements.key.value = '';
                }
            },
            submit: async event => {
                const fd = new FormData(event.target);
                const input = Object.fromEntries(['name', 'mode', 'url', 'model', 'backupModel', 'profileId', 'key'].map(key => [key, String(fd.get(key) ?? '')]));
                // 填错的地址会被清洗成空串，先在这里拦住，别让人以为存上了。
                const cleaned = visionSettings(input);
                if (input.mode === 'profile' && !input.profileId) return ui.toast('请选择酒馆视觉模型连接配置');
                if (input.mode === 'endpoint' && !(cleaned.url && cleaned.model)) return ui.toast('请填写模型名和 HTTPS 接口地址，本机地址可用 HTTP');
                const button = event.target.querySelector('.lv-primary');
                if (button.disabled) return;
                button.disabled = true;
                try {
                    await data.visionLines.save({ ...input, clearKey: fd.has('clearKey') }, { id: line?.id ?? '', use: !line });
                    if (fd.has('enableImages')) await data.updateSettings({ api: { modelImages: { enabled: true } } });
                    close();
                    done();
                } catch (error) { showError(ctx, error); }
                finally { button.disabled = false; }
            },
        }),
    });
}

export function visionLines(ctx, { repaint }) {
    const { data, ui } = ctx;
    const local = !!data.capabilities?.localTools;
    if (local) {
        return { html: section('vision', '识图', `<p class="lv-note">现在用：${esc(visionStatus(data))}</p>${foot(bookButton)}`), handlers: {} };
    }
    const list = data.visionLines.list(), profiles = data.listConnectionProfiles();
    const note = line => (line.mode === 'profile' ? `酒馆连接配置 · ${profiles.find(p => p.id === line.profileId)?.name ?? '找不到了'}`
        : [line.model === line.name ? '' : line.model, host(line.url), line.hasKey ? '' : '没填密钥'].filter(Boolean).join(' · '));
    const body = `<p class="lv-note">聊天模型看不了图时，由它先把图认成文字。</p>`
        + pickList(list.map(line => pickRow({ act: 'vision-use:' + line.id, title: line.name, note: note(line), on: line.active, edit: 'vision-edit:' + line.id })))
        + (list.some(line => line.active) ? '' : `<p class="lv-note">${list.length ? '现在没用任何一条，点一条就用它。' : '还没填。智谱的 key 免费，两分钟配好。'}</p>`)
        + '<p class="lv-note" data-vision-result role="status"></p>'
        + foot(list.some(line => line.active) ? btn('vision-test', '测一下', 'lv-paperbtn') : '', btn('vision-add', '加一个', 'lv-paperbtn'), btn('vision-zhipu', '配免费的智谱', list.length ? 'lv-paperbtn' : 'lv-primary'));
    return {
        html: section('vision', '识图', body),
        handlers: {
            'vision-use': async id => { try { await data.visionLines.use(id); repaint(); } catch (error) { showError(ctx, error); } },
            'vision-edit': id => editSheet(ctx, list.find(line => line.id === id), repaint),
            'vision-add': () => editSheet(ctx, null, repaint),
            'vision-zhipu': () => zhipuSheet(ctx, repaint),
            'vision-test': async (_, button) => {
                if (!ctx.isEnabled()) return ui.toast('先打开总开关再测');
                const out = button.closest('[data-lines]').querySelector('[data-vision-result]');
                button.disabled = true;
                try { out.textContent = (await withBusy(ctx, '正在测试识图模型…', () => data.testVision())).message; }
                catch (error) { showError(ctx, error); }
                finally { button.disabled = false; }
            },
        },
    };
}
