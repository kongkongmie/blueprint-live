import { btn, icon } from '../../parts.js';
import { openLocationPanel } from '../location-panel.js';
import { imageFields, imageGuide, previewPhoto, wireCamera } from '../image-panel.js';
import { showError } from '../shared.js';

const tools = { image: '图片', voice: '语音', transfer: '转账', redpacket: '红包', location: '位置', link: '链接', share: '分享卡片' };
// 表情在输入框左边单独有键，加号面板里不再放。
export const panel = Object.entries(tools).map(([key, title]) => btn('rich:' + key, icon(key, 23) + title, 'lv-tool')).join('');

export function openRichForm(ctx, id, kind, guided = false, batch = false) {
    if (kind === 'location') return openLocationPanel(ctx, id);
    if (kind === 'image' && !guided && imageGuide(ctx, () => openRichForm(ctx, id, kind, true, batch))) return;
    const field = (name, title, attrs = '') => `<label class="lv-field">${title}<input name="${name}" autocomplete="off" ${attrs}></label>`;
    const area = (name, title) => `<label class="lv-field">${title}<textarea name="${name}" rows="3" required></textarea></label>`;
    const amount = field('amount', '金额', 'inputmode="decimal" required');
    const forms = {
        image: kind === 'image' ? imageFields(ctx.data.imageDelivery()) : '',
        voice: area('text', '语音内容') + field('seconds', '秒数（留空按字数估算）', 'inputmode="numeric"'),
        transfer: amount + field('note', '备注', 'required'),
        redpacket: amount + field('note', '备注', 'required'),
        link: field('url', '网址（与标题至少填一项）', 'inputmode="url"') + field('title', '标题') + field('desc', '一句描述'),
        share: '<label class="lv-field">应用<select name="app"><option>小红书</option><option>微博</option><option>外卖</option><option>自定义</option></select></label>'
            + '<div data-custom hidden>' + field('custom', '应用名', 'maxlength="20"') + '</div>' + field('title', '标题', 'required') + area('body', '正文'),
    };
    const hint = ['transfer', 'redpacket'].includes(kind) ? '<p class="lv-note">仅作聊天记录，不影响钱包和正文余额。</p>' : '';
    ctx.ui.sheet(`<form class="lv-richform"><h2>${tools[kind]}</h2>${hint}${forms[kind]}<div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">${batch ? '加入待发送' : '发送'}</button></div></form>`, {
        ariaLabel: tools[kind],
        wire: (sheet, close) => {
            const form = sheet.querySelector('form');
            const submit = form.querySelector('[type=submit]');
            if (kind === 'image') wireCamera(form, form.elements.file);
            form.onchange = () => {
                if (kind === 'image') previewPhoto(form);
                if (kind === 'share') form.querySelector('[data-custom]').hidden = form.elements.app.value !== '自定义';
            };
            form.onkeydown = e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.tagName === 'TEXTAREA') {
                    e.preventDefault();
                    form.requestSubmit();
                }
            };
            form.onsubmit = async e => {
                e.preventDefault();
                if (submit.disabled) return;
                const fields = Object.fromEntries(new FormData(form));
                if (fields.app === '自定义') fields.app = fields.custom;
                if (!fields.file?.size) delete fields.file;
                if (kind === 'image' && !fields.file && !fields.desc.trim()) return ctx.ui.toast('请选择图片或写一句描述');
                submit.disabled = true;
                try {
                    const draft = await ctx.data.queueDraft(id, { kind, ...fields });
                    if (sheet.isConnected) close();
                    if (fields.file && !draft.src) ctx.ui.toast('图片没传上去，先用文字描述代替');
                } catch (error) {
                    submit.disabled = false;
                    showError(ctx, error);
                }
            };
        },
    });
}

export { openStickerPicker } from './sticker-picker.js';
