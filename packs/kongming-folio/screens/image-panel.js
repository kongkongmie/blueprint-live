import { icon, btn } from '../parts.js';
import { wire } from './shared.js';

/** 手机上多一颗「拍照」。选图框列了具体格式，安卓只会开相册；相机要单独一个带 capture 的框。拍到的塞回选图框，后面一样走。 */
export const cameraButton = () => `<label class="lv-btn lv-paperbtn lv-camera">${icon('camera', 17)}<span>拍照</span><input type="file" accept="image/*" capture="environment" data-camera aria-label="拍照"></label>`;
export function wireCamera(root, picker) {
    const camera = root.querySelector('[data-camera]');
    if (!camera) return;
    camera.onchange = event => {
        event.stopPropagation();
        if (!camera.files[0]) return;
        const list = new DataTransfer();
        list.items.add(camera.files[0]);
        picker.files = list.files;
        camera.value = '';
        picker.dispatchEvent(new Event('change', { bubbles: true }));
    };
}

export function imageFields(route) {
    const hint = route === 'direct' ? '回信模型将直接查看图片' : route === 'assistant' ? '识图助手会把画面转述给对方' : '模型看不到图片，写一句描述它会更懂';
    return `<label class="lv-photo-pick"><input type="file" name="file" accept="image/png,image/jpeg,image/webp,image/gif">
        <img hidden alt="待发送预览"><span>${icon('image', 38)}选择本地图片</span></label>${cameraButton()}
        <p class="lv-photo-tip">${hint}</p><label class="lv-field">画面描述（选填）<textarea name="desc" rows="2" placeholder="也可以只发文字描述"></textarea></label>`;
}

export function previewPhoto(form) {
    const file = form.elements.file.files[0];
    const img = form.querySelector('img');
    img.hidden = true;
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        if (!form.isConnected || form.elements.file.files[0] !== file) return;
        img.onload = () => { img.hidden = false; };
        img.src = reader.result;
    };
    reader.readAsDataURL(file);
}

/** 首次发图引导只给一个结论：direct 直传 / assistant 已配识图助手 / zhipu 没有任何办法看图（引导去填智谱 key）。 */
export function imageGuideState(data) {
    const route = data.imageDelivery();
    return route === 'direct' ? 'direct' : route === 'assistant' ? 'assistant' : 'zhipu';
}

const GUIDE_COPY = {
    direct: ['你现在的模型能直接看图，描述可以不写。', null],
    assistant: ['图片会先由智谱识别成文字，再交给 TA。', null],
    zhipu: ['你现在的线路看不到图片。填一个免费的智谱 key，由它识别图片。', 'zhipu'],
};

export function imageGuide({ data, ui }, next) {
    if (data.getSettings().appearance.imageGuideSeen) return false;
    const state = imageGuideState(data);
    const [line] = GUIDE_COPY[state];
    const actions = state === 'zhipu'
        ? btn('later', '先不用，只发文字描述', 'lv-paperbtn') + btn('setup', '去填智谱 key', 'lv-primary')
        : btn('continue', '好的', 'lv-primary');
    ui.sheet(`<div class="lv-photo-guide" data-guide="${state}">${icon('image', 36)}<h2>第一次寄照片</h2><p>${line}</p></div>
        <div class="lv-sheetactions">${actions}</div>`, {
        ariaLabel: '第一次寄照片', wire: sheet => wire(sheet, {
            continue: next, later: next, setup: () => ui.navigate('settings/vision'),
        }),
    });
    void data.updateSettings({ appearance: { imageGuideSeen: true } }).catch(() => ui.toast('未能保存引导偏好'));
    return true;
}
