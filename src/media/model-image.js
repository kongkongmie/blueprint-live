// 只处理本轮站内文件。请求结束后不保存像素或 data URL。
export function modelImageSettings(value = {}) {
    const clamp = (raw, fallback, min, max) => Number.isFinite(raw)
        ? Math.min(max, Math.max(min, Math.trunc(raw))) : fallback;
    return {
        enabled: value?.enabled !== false,
        directMode: ['yes', 'no'].includes(value?.directMode) ? value.directMode : 'auto',
        maxCount: clamp(value?.maxCount, 2, 1, 4),
        maxKiB: clamp(value?.maxKiB, 256, 32, 512),
    };
}

export async function compressModelImage(blob, maxBytes, signal, win = globalThis) {
    const image = await win.createImageBitmap(blob);
    try {
        const canvas = win.document.createElement('canvas');
        const ctx = canvas.getContext('2d', { alpha: false });
        for (const edge of [1024, 768, 512, 384, 256]) {
            signal?.throwIfAborted();
            const scale = Math.min(1, edge / Math.max(image.width, image.height));
            canvas.width = Math.max(1, Math.round(image.width * scale));
            canvas.height = Math.max(1, Math.round(image.height * scale));
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            // JPEG 兼容各条已核查的线路。按实际编码字节限额。
            for (const quality of [0.82, 0.62, 0.42]) {
                const url = canvas.toDataURL('image/jpeg', quality);
                const base64 = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(url)?.[1];
                if (!base64) continue;
                const bytes = base64.length * 3 / 4 - (base64.match(/=*$/)[0].length);
                if (bytes <= maxBytes) {
                    // 跨模型通用的粗估，真实计费由上游按实际图块计算。
                    const tokens = 85 + 170 * Math.ceil(canvas.width / 512) * Math.ceil(canvas.height / 512);
                    return { url, bytes, tokens };
                }
            }
        }
        throw new Error('压缩后图片仍超限');
    } finally {
        image.close();
    }
}

export async function loadModelImages(candidates, settings, read, signal) {
    const images = new Map();
    let failed = 0;
    for (const { id, src } of candidates.slice(0, settings.maxCount)) {
        signal.throwIfAborted();
        try {
            images.set(id, await read(src, settings.maxKiB * 1024, signal));
        } catch {
            signal.throwIfAborted();
            failed++;
        }
    }
    return { images, failed };
}

export function attachModelImages(prompt, candidates, loaded, maxTokens) {
    const content = [{ type: 'text', text: prompt.transcriptMessage?.content }];
    const stats = { count: 0, bytes: 0, wireBytes: 0, tokens: 0, failed: loaded.failed, skipped: 0 };
    for (const { id } of candidates) {
        const image = loaded.images.get(id);
        if (!image || stats.tokens + image.tokens > maxTokens) continue;
        const part = { type: 'image_url', image_url: { url: image.url } };
        content.push(part);
        stats.count++;
        stats.bytes += image.bytes;
        stats.wireBytes += JSON.stringify(part).length + 1;
        stats.tokens += image.tokens;
    }
    stats.skipped = Math.max(0, candidates.length - stats.count - stats.failed);
    const messages = stats.count
        ? prompt.messages.map(m => m === prompt.transcriptMessage ? { ...m, content } : m)
        : prompt.messages;
    return { messages, imageStats: stats };
}
