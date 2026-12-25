// 64×64 单色 PNG，测试不会读取用户的照片或聊天。
const RED_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAb0lEQVR4nO3PAQkAAAyEwO9feoshgnABdLep8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3IPanc8OLDQitxAAAAAElFTkSuQmCC';

export function visionProbeMessages() {
    return [{ role: 'user', content: [
        { type: 'text', text: '图片的主色是什么？仅答 RED、GREEN、BLUE 或 UNKNOWN。\n[LOAD:]' },
        { type: 'image_url', image_url: { url: RED_PNG } },
    ] }];
}

export function recognizesProbe(text) {
    return /^(?:red|红(?:色)?)[。.!！\s]*$/i.test(String(text ?? '').replace(/\[LOAD:\]/ig, '').replace(/[*"`]/g, '').trim());
}
