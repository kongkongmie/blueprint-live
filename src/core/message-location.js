export const MESSAGE_LOCATION_NOTICE = 'BigDataCloud 将接收本次定位坐标与网络 IP，用来查找附近地名，并匿名改进定位服务。也可改为手填。';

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
    return async ({ confirmed = false } = {}) => {
        const fallback = message => ({ ok: false, fallback: 'manual', message });
        if (!kernel.isEnabled()) return fallback('请先开启蓝图 Live。');
        // 用不了就先说，别让人点完同意才知道。
        if (!win?.isSecureContext || !win.navigator?.geolocation) return win?.isSecureContext === false
            ? { ...fallback('酒馆地址是 http 开头，浏览器不给用 GPS。'), blocked: true,
                help: `想用 GPS：安卓 Chrome 打开 chrome://flags，搜 insecure origins，填上 ${win.location?.origin ?? '酒馆地址'} 并选 Enabled，再重启浏览器。不想弄就手填。` }
            : { ...fallback('这个浏览器不支持定位。可以手填，或按网络估个城市。'), blocked: true };
        if (confirmed !== true) return { ok: false, needsConfirm: true, notice: MESSAGE_LOCATION_NOTICE };
        const controller = new AbortController();
        const untrack = kernel.requests.track(controller);
        try {
            const { coords } = await position(win.navigator.geolocation);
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
            return fallback(error?.code === 1 ? '浏览器没拿到定位权限。到浏览器和系统设置里放行，或手填。'
                : error?.code === 3 ? '等了 20 多秒还没定位到，再试一次或手填。' : '定位或查询地名失败，请手填区名或街道。');
        } finally {
            untrack();
        }
    };
}
