import { windowPosition } from './location-window.js';

export const MESSAGE_LOCATION_NOTICE = '坐标会发给 BigDataCloud 查附近地名。它也会看到你的 IP，并用这些信息匿名改进服务。Live 不保存坐标，聊天里只发你确认的地名。';

export function realPlaceName(value) {
    const text = String(value ?? '').trim();
    if (!text || /[\d０-９]|https?:|[\x00-\x1f]/iu.test(text)) return '';
    return text.slice(0, 40);
}

const ROUGH_METERS = 3000; // 误差比这还大，多半没用上 GPS，只敢说到区

/** 地名写到街道：「徐汇区天平路街道」。只查到城市就返回空。 */
function placeOf({ locality, city, localityInfo }, rough) {
    const district = realPlaceName(locality) === realPlaceName(city) ? '' : realPlaceName(locality);
    const levels = (localityInfo?.administrative ?? []).filter(row => row?.adminLevel >= 8).sort((a, b) => a.adminLevel - b.adminLevel);
    const street = rough ? '' : realPlaceName(levels[0]?.name);
    if (!street || street === district) return district;
    return realPlaceName(district + (/^[\u4e00-\u9fff]/.test(street) ? '' : ' ') + street);
}

/** 先要 GPS；室内搜不到星就退一步，用手机的基站和 Wi-Fi 定位。 */
async function position(geolocation) {
    const get = options => new Promise((resolve, reject) => geolocation.getCurrentPosition(resolve, reject, options));
    try { return await get({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }); }
    catch (error) {
        if (error?.code === 1) throw error;
        return get({ enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 });
    }
}

export function createMessageLocator({ kernel, win, fetchImpl }) {
    return async ({ confirmed = false, signal, onFailure } = {}) => {
        const fallback = message => ({ ok: false, fallback: 'manual', message });
        if (!kernel.isEnabled()) return fallback('请先开启蓝图 Live。');
        const popup = win?.isSecureContext === false;
        if (popup ? !win.open : !win?.navigator?.geolocation) {
            return { ...fallback('这个浏览器不支持定位，可以手填或按网络估计城市。'), blocked: true };
        }
        if (signal?.aborted) return fallback('定位已取消。');
        if (confirmed !== true) return { ok: false, needsConfirm: true, notice: (popup ? '会弹出一个小网页来定位，拿到位置后自动关掉。' : '') + MESSAGE_LOCATION_NOTICE };
        const controller = new AbortController();
        const cancel = () => controller.abort();
        signal?.addEventListener('abort', cancel);
        const untrack = kernel.requests.track(controller);
        try {
            const { coords } = popup ? await windowPosition(win, controller.signal, onFailure) : await position(win.navigator.geolocation);
            if (!kernel.isEnabled() || controller.signal.aborted) return fallback('定位已取消。');
            const { latitude, longitude } = coords;
            if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
                return fallback('浏览器定位失败，请手填区名或街道。');
            }
            const query = new URLSearchParams({ latitude, longitude, localityLanguage: 'zh-Hans' });
            const response = await (fetchImpl ?? globalThis.fetch)(`https://api.bigdatacloud.net/data/reverse-geocode-client?${query}`, {
                signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
            });
            if (!response.ok) return fallback('附近地名查询失败，请手填区名或街道。');
            const rough = coords.accuracy > ROUGH_METERS, found = await response.json();
            if (!kernel.isEnabled() || controller.signal.aborted) return fallback('定位已取消。');
            const place = placeOf(found, rough);
            return place ? { ok: true, place, ...(rough && { rough }) } : fallback('附近地名未能识别，请手填区名或街道。');
        } catch (error) {
            if (controller.signal.aborted) return fallback('定位已取消，可以手填。');
            if (error?.locationError) return fallback(error.locationError);
            return fallback(error?.code === 1 ? '浏览器没拿到定位权限。到浏览器和系统设置里放行，或手填。'
                : error?.code === 3 ? '等了 20 多秒还没定位到，再试一次或手填。' : '定位或查询地名失败，请手填区名或街道。');
        } finally {
            signal?.removeEventListener('abort', cancel);
            untrack();
        }
    };
}
