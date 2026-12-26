// 天气与城市定位：Open-Meteo 免密钥双城天气（1 小时缓存）+ 浏览器定位 / 显式确认的 IP 粗定位。
// 隐私铁律：只存城市名、那座城市的时区与天气摘要；经纬度坐标仅在内存临时请求时使用，绝不落盘、绝不发给模型。
import { deviceOffset, zoneOffset } from './device-zone.js';
import { cityKey as normCity, contactWeatherSpec, createStoryWeather, describeWeather, weatherSnapshot } from './story-weather.js';

export const WEATHER_CACHE_TTL_MS = 3_600_000;
export const IP_LOCATE_NOTICE = '会向定位网站（geojs.io，不行再换 ip.sb、ipwho.is）发送你当前的网络 IP，只换回一个大致城市名，不存经纬度。开着代理时认出来的可能是代理那边的城市，请直接写城市名。';

const hasOwn = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

export function wmoToWeather(code) {
    const c = Number(code);
    if (c === 0) return { text: '晴', icon: 'sun' };
    if (c === 1 || c === 2) return { text: '多云', icon: 'weather' };
    if (c === 3) return { text: '阴', icon: 'cloud' };
    if (c === 45 || c === 48) return { text: '雾', icon: 'cloud' };
    if ([51, 53, 55, 56, 57].includes(c)) return { text: '毛毛雨', icon: 'rain' };
    if ([61, 80].includes(c)) return { text: '小雨', icon: 'rain' };
    if ([63, 81].includes(c)) return { text: '中雨', icon: 'rain' };
    if ([65, 66, 67, 82].includes(c)) return { text: '大雨', icon: 'rain' };
    if ([71, 73, 75, 77, 85, 86].includes(c)) return { text: '雪', icon: 'cloud' };
    if ([95, 96, 99].includes(c)) return { text: '雷阵雨', icon: 'rain' };
    return { text: '多云', icon: 'weather' };
}

function buildHourlySlice(forecast, nowMs) {
    const times = forecast?.hourly?.time ?? [];
    const temps = forecast?.hourly?.temperature_2m ?? [];
    const codes = forecast?.hourly?.weather_code ?? [];
    const out = [];
    for (let i = 0; i < times.length && out.length < 4; i++) {
        const t = String(times[i] ?? '');
        const hhmm = /(\d{2}:\d{2})$/.exec(t)?.[1] ?? t.slice(-5);
        const ms = Date.parse(t);
        if (!Number.isFinite(ms) || ms >= nowMs - 1_800_000) {
            const w = wmoToWeather(codes[i]);
            out.push({ time: hhmm, text: w.text, icon: w.icon, temp: Math.round(Number(temps[i] ?? 0)) });
        }
    }
    return out;
}

// 依次试，哪家通用哪家。免费接口都会限流，单靠一家不稳。
const IP_SERVICES = [
    'https://get.geojs.io/v1/ip/geo.json',
    'https://api.ip.sb/geoip',
    'https://ipwho.is/?fields=success,city,timezone&lang=zh-CN',
];

export function createWeatherService({ store, kernel, clock, getSettings, fetchImpl, navigatorObj, locationObj, bus, subApi, offsetMinutes } = {}) {
    const doFetch = (...args) => {
        const fn = fetchImpl ?? globalThis.fetch;
        if (typeof fn !== 'function') throw new Error('fetch 不可用');
        return fn(...args);
    };
    const getCached = city => {
        const key = normCity(city);
        if (!key) return null;
        const cache = store.getPhoneState().weatherCache;
        return hasOwn(cache, key) ? cache[key] : null; // 防 __proto__ / constructor 之类城市名读到原型属性
    };

    const getStoryWeather = createStoryWeather({ store, kernel, clock, getSettings, subApi, bus });
    const params = ({ userCity = getSettings().location?.city ?? '', contact, contactCity, world, story } = {}) => ({
        userCity: String(userCity).trim(),
        spec: contactWeatherSpec(contact ?? (contactCity ? { city: contactCity } : null), {
            ...world, story, now: clock.now(), offsetMinutes,
        }),
    });
    function getCachedWeather(options) {
        const phone = store.getPhoneState();
        return weatherSnapshot({ ...params(options), cache: phone.weatherCache ?? {}, storyCache: phone.storyWeather ?? {} });
    }

    async function fetchCityWeather(city, { force = false } = {}) {
        const name = String(city ?? '').trim();
        if (!name) return null;
        const key = normCity(name);
        const now = clock.now();
        const cached = getCached(name);
        if (cached && !force && (now - cached.fetchedAt) < WEATHER_CACHE_TTL_MS) return cached;
        if (!kernel.isEnabled()) return cached;
        if (!getSettings().realtime?.weatherEnabled && !force) return cached;

        const controller = new AbortController();
        const untrack = kernel.requests.track(controller);
        try {
            const geoRes = await doFetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=zh&format=json`, { signal: controller.signal });
            if (!geoRes?.ok) return cached ? { ...cached, stale: true } : null;
            const geo = await geoRes.json();
            const hit = geo?.results?.[0];
            if (!hit || !Number.isFinite(Number(hit.latitude)) || !Number.isFinite(Number(hit.longitude))) {
                return cached ? { ...cached, stale: true } : null;
            }
            const lat = Number(hit.latitude);
            const lon = Number(hit.longitude);
            const tz = String(hit.timezone || 'auto');

            if (!kernel.isEnabled() || controller.signal.aborted) return cached;
            const wxRes = await doFetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&hourly=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=${encodeURIComponent(tz)}&forecast_days=2`, { signal: controller.signal });
            if (!wxRes?.ok) return cached ? { ...cached, stale: true } : null;
            const wx = await wxRes.json();
            if (!kernel.isEnabled() || controller.signal.aborted) return cached;
            const cur = wx?.current ?? {};
            const info = wmoToWeather(cur.weather_code);
            const record = {
                city: String(hit.name || name),
                source: 'live',
                timezone: tz,
                fetchedAt: now,
                current: {
                    temp: Math.round(Number(cur.temperature_2m ?? 0)),
                    text: info.text,
                    icon: info.icon,
                    hi: Math.round(Number(wx?.daily?.temperature_2m_max?.[0] ?? cur.temperature_2m ?? 0)),
                    lo: Math.round(Number(wx?.daily?.temperature_2m_min?.[0] ?? cur.temperature_2m ?? 0)),
                },
                hourly: buildHourlySlice(wx, now),
            };
            await store.mutatePhone(p => {
                p.weatherCache ??= {};
                if (key === '__proto__') return; // 城市名不得污染原型
                p.weatherCache[key] = record;
            });
            bus?.emit?.('weather:changed', { city: name });
            return record;
        } catch {
            return cached ? { ...cached, stale: true } : null;
        } finally {
            untrack();
        }
    }

    async function getDualWeather(options = {}) {
        const { userCity, spec } = params(options);
        const { force = false } = options;
        const snapshot = getCachedWeather(options);
        if (!kernel.isEnabled()) return snapshot;
        const showRealUser = !options.storyOnly || snapshot.contactSource === 'live';
        const me = showRealUser && userCity ? await fetchCityWeather(userCity, { force }) : snapshot.me;
        let ta = snapshot.ta;
        if (spec?.source === 'live') ta = snapshot.sameCity ? me : await fetchCityWeather(spec.city, { force });
        // 首页、翻楼和天气页重绘只读剧情天气缓存。只有用户手动刷新才允许请求模型。
        if (force && spec?.source === 'story') ta = await getStoryWeather(spec);
        return describeWeather(userCity, spec, me, ta);
    }

    async function detectCityByIp({ confirmed = false } = {}) {
        if (confirmed !== true) return { ok: false, needsConfirm: true, notice: IP_LOCATE_NOTICE }; // 必须是字面 true，字符串 'false' 之类不算同意
        if (!kernel.isEnabled()) return { ok: false, fallback: 'manual', message: '请先开启蓝图 Live' };
        let reached = false;
        for (const url of IP_SERVICES) {
            if (!kernel.isEnabled()) break;
            try {
                const res = await doFetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(6000) });
                if (!res?.ok) continue;
                const data = await res.json();
                reached = true;
                if (data?.success === false || !data?.city) continue;
                const zone = typeof data.timezone === 'string' ? data.timezone : data.timezone?.id;
                const city = String(data.city).slice(0, 40), there = zoneOffset(zone, clock.now());
                // 网络那头的钟和设备对不上，多半是代理：城市也不能信，换一家问还是一样。
                if (there != null && there !== (offsetMinutes ?? deviceOffset(clock.now()))) {
                    return { ok: false, fallback: 'manual', message: `网络显示在 ${city}，和这台设备的时间对不上，多半开着代理。请直接写城市名` };
                }
                return { ok: true, city, source: 'ip' };
            } catch { /* 换下一家 */ }
        }
        return { ok: false, fallback: 'manual', message: reached ? '定位网站认不出你在哪座城市，请直接写城市名' : '三个定位网站都连不上，请直接写城市名' };
    }

    return { getCached, getCachedWeather, fetchCityWeather, getDualWeather, detectCityByIp };
}
