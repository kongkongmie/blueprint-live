// 写长文前给联系人整理角色卡的那一页。只画纸面；请求和存卡由 life-meet.js 在点击后发起。
import { esc } from '../parts.js';

const FIELDS = [['name', '名字', 1, 100], ['description', '描述', 7, 12000], ['personality', '性格', 3, 4000], ['scenario', '处境', 3, 4000], ['firstMessage', '开场白', 4, 6000]];
export const cardErrors = {
    SUBAPI_UNCONFIGURED: '还没接模型', CARD_DRAFT_INVALID: '这次没整理成，可以再试一次', CARD_EXISTS: '酒馆里已有同名文件，没有覆盖',
    CONTACT_MISSING: '找不到这位联系人', CONTACT_CHANGED: '联系人资料刚刚变了，请再存一次', SAVE_FAILED: '没能确认存卡，再点一次会接着存',
    HOST_ONLY: '请回酒馆主页存卡', TIMEOUT: '等得太久了，请重试',
};
const button = (action, text, cls = '') => `<button type="button" data-m="card-${action}" class="${cls}">${text}</button>`;

export function cardPage(make, { name, staged }) {
    const note = make.error ? `<p class="lv-mnote" role="status">${esc(make.error)}</p>` : '';
    let body, foot;
    if (make.phase === 'busy') {
        body = `<p role="status">正在整理…</p>`;
        foot = button('cancel', '取消', 'lv-cardquiet');
    } else if (make.fields) {
        const saving = make.phase === 'saving';
        body = `<p>请检查一遍，不对的地方直接改。</p>${FIELDS.map(([key, label, lines, max]) => `<label><small>${label}</small><textarea data-field="${key}" rows="${lines}" maxlength="${max}" ${saving ? 'disabled' : ''}>${esc(make.fields[key])}</textarea></label>`).join('')}`;
        foot = saving ? '<p class="lv-mnote" role="status">正在存…</p>'
            : note + button('save', '存进酒馆', 'lv-cardmain') + button('stage', '先对戏', 'lv-cardquiet');
    } else {
        body = `<p>用你的酒馆预设写长文，要先给 TA 整理一张角色卡，会请求一次模型。</p>${staged ? '<p>存好后，会先结束这场对戏并保存，再打开长文。</p>' : ''}`;
        foot = note + (make.code === 'SUBAPI_UNCONFIGURED' ? button('connect', '去接模型', 'lv-cardmain') : button('draft', '整理', 'lv-cardmain'))
            + button('stage', '先对戏', 'lv-cardquiet');
    }
    return `<div class="lv-cardbody"><small>${esc(name)}</small><h1>整理角色卡</h1>${body}</div><footer class="lv-cardfoot">${foot}</footer>`;
}
