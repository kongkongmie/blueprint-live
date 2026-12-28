// 复用头像压缩和站内上传。聊天图片失败只留描述，头像仍可退回小图。
export const prepareAvatar = (file, host, guard, marker) => prepareImage(file, host, 'avatar', guard, marker);
export const prepareChatImage = (file, host, guard) => prepareImage(file, host, 'img', guard).catch(() => '');
export const prepareLifeDrawImage = (file, host, guard) => prepareImage(file, host, 'img', guard, 'life-draw-').catch(() => '');

export const prepareBubbleSticker = (file, host, guard) => prepareImage(file, host, 'img', guard, 'bubble-', 256);

export const prepareBackground = (file, host, guard) => prepareImage(file, host, 'bg', guard);

async function prepareImage(file, host, kind, guard, marker = '', maxEdge = 0) {
    const background = kind === 'bg';
    const chat = kind === 'img';
    if (!file || !/^image\/(png|jpeg|webp|gif)$/i.test(file.type || '')) throw new Error('请选择 PNG / JPG / WebP / GIF 格式的图片');
    const read = blob => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.readAsDataURL(blob);
    });
    let dataUrl = await read(file);
    try {
        const image = new Image();
        await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = dataUrl; });
        const edge = maxEdge || (background ? 1620 : chat ? 1280 : 256);
        const scale = Math.min(1, edge / image.width, edge / image.height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        dataUrl = canvas.toDataURL('image/webp', 0.8);
    } catch { if (background) throw new Error('无法解码这张图片'); /* 无法缩放时保留原图，仍执行大小限制。 */ }
    const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
    if (!match) throw new Error('图片格式不支持');
    const bytes = Math.floor(match[2].length * 3 / 4) - (match[2].endsWith('==') ? 2 : match[2].endsWith('=') ? 1 : 0);
    if (bytes <= (maxEdge ? 200 : chat || background ? 2048 : 200) * 1024 && host.capabilities?.localMedia) {
        guard?.();
        return dataUrl;
    }
    if (bytes <= (maxEdge ? 200 : chat || background ? 2048 : 200) * 1024 && host.uploadUserFile) {
        const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
        const name = `bp-live-${kind}-${marker}${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
        guard?.();
        try { return await host.uploadUserFile(name, match[2]); } catch { /* 退回小图 */ }
    }
    if (background) {
        guard?.();
        if (bytes <= 256 * 1024) return dataUrl;
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = document.createElement('canvas');
        const ratio = Math.min(1, 960 / Math.max(image.width, image.height));
        canvas.width = Math.max(1, Math.round(image.width * ratio));
        canvas.height = Math.max(1, Math.round(image.height * ratio));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        const small = canvas.toDataURL('image/webp', .58);
        if (small.length < 360000) return small;
        throw new Error('上传失败，请换一张更小的图片');
    }
    if (chat) return '';
    if (bytes > 64 * 1024) throw new Error('图片太大');
    return dataUrl;
}
