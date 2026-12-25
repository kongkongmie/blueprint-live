export const MESSAGE_LOCATION_NOTICE = 'BigDataCloud 将接收本次定位坐标与网络 IP，用来查找附近地名，并匿名改进定位服务。也可改为手填。';

export function realPlaceName(value) {
    const text = String(value ?? '').trim();
    if (!text || /[\d０-９]|https?:|[\x00-\x1f]/iu.test(text)) return '';
    return text.slice(0, 40);
}

export function createMessageLocator({ kernel, win, fetchImpl }) {
    return async ({ confirmed = false } = {}) => {
        const fallback = message => ({ ok: false, fallback: 'manual', message });
        if (!kernel.isEnabled()) return fallback('请先开启蓝图 Live。');
        // 用不了就先说，别让人点完同意才知道。
        if (!win?.isSecureContext || !win.navigator?.geolocation) return { ...fallback('浏览器只给 https 地址定位，现在这个地址用不了。可以手填，或按网络估个城市。'), blocked: true };
        if (confirmed !== true) return { ok: false, needsConfirm: true, notice: MESSAGE_LOCATION_NOTICE };
        const controller = new AbortController();
        const untrack = kernel.requests.track(controller);
        try {
            const { coords } = await new Promise((resolve, reject) => {
                win.navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 15000, maximumAge: 60000 });
            });
            if (!kernel.isEnabled() || controller.signal.aborted) return fallback('定位已取消。');
            const { latitude, longitude } = coords;
            if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
                return fallback('浏览器定位失败，请手填区名或街道。');
            }
            const query = new URLSearchParams({ latitude, longitude, localityLanguage: 'zh' });
            const response = await (fetchImpl ?? globalThis.fetch)(`https://api.bigdatacloud.net/data/reverse-geocode-client?${query}`, {
                signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
            });
            if (!response.ok) return fallback('附近地名查询失败，请手填区名或街道。');
            const { locality, city } = await response.json();
            if (!kernel.isEnabled() || controller.signal.aborted) return fallback('定位已取消。');
            const district = realPlaceName(locality);
            const place = district === realPlaceName(city) ? '' : district;
            return place ? { ok: true, place } : fallback('附近地名未能识别，请手填区名或街道。');
        } catch (error) {
            return fallback(error?.code === 1 ? '浏览器没拿到定位权限。到浏览器和系统设置里放行，或手填。'
                : error?.code === 3 ? '等了 15 秒还没定位到，再试一次或手填。' : '定位或查询地名失败，请手填区名或街道。');
        } finally {
            untrack();
        }
    };
}
