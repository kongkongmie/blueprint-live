// 内置的窗景：[叫法, 见面前那句（不编天气的留空）, 画面偏暗]。素材库的 weather/skies.json 取到后以它为准。
export const SKIES = {
    sun: ['晴天', '那边是晴天'], rain: ['雨窗', '那边在下雨'], 'rain-night': ['夜雨', '夜里在下雨', true], 'rain-forest': ['森林雨', '山里在下雨'],
    'rain-city': ['城市夜雨', '城里在下雨', true], 'snow-day': ['落雪', '那边下雪了'], 'snow-night': ['雪夜', '雪还没停', true], 'spring-petals': ['落花', '花开始落了'],
    'pool-sun-a': ['晴波', ''], 'pool-sun-b': ['碧池', ''], 'cloud-window': ['机窗', '', true], 'oil-peony': ['牡丹', '', true], 'heem-cup': ['银杯', '', true], 'heem-wine': ['酒杯', '', true],
    'glass-angel': ['天使窗', '', true], 'glass-lily': ['百合窗', ''], 'glass-chapel': ['长窗', '', true], 'glass-patch': ['彩影', ''], 'glass-rain': ['彩窗雨', '外面在下雨', true], 'glass-lamp': ['雨灯', '外面在下雨', true],
};
export const skyInfo = key => Object.hasOwn(SKIES, key) ? SKIES[key] : undefined;
// 纸页盖住下半屏时，把画面往上提多少（%），让杯子、花、机窗露得出来；对戏整屏不提。
export const LIFT = {
    'rain-city': 13, 'snow-night': 6, 'pool-sun-a': 8, 'pool-sun-b': 8, 'cloud-window': 12, 'oil-peony': 18, 'heem-cup': 24, 'heem-wine': 8,
};
const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const known = key => typeof key === 'string' && key.length <= 40 && KEY.test(key);
let shelf = Object.keys(SKIES);
export const skyShelf = () => shelf;
// 库里的名单决定选择器列哪些、怎么排；从名单拿掉的，旧见面页仍认得。读不懂就不动。
export function stockSkies(raw) {
    if (raw?.version !== 1 || !Array.isArray(raw.items)) return false;
    const next = new Set();
    for (const item of raw.items.slice(0, 200)) {
        const title = typeof item?.title === 'string' ? item.title.trim().slice(0, 12) : '';
        if (!known(item?.key) || !title) continue;
        SKIES[item.key] = [title, typeof item.line === 'string' ? item.line.trim().slice(0, 24) : '', item.dark === true];
        LIFT[item.key] = Number.isFinite(item.lift) ? Math.min(30, Math.max(0, item.lift)) : 0;
        next.add(item.key);
    }
    if (!next.size) return false;
    shelf = [...next];
    return true;
}
// 白天的画面：静图取不到时日夜都落回内置的晴天图。
export const SUNNY = new Set(['sun', 'spring-petals', 'snow-day', 'pool-sun-a', 'pool-sun-b', 'cloud-window']);

export function chooseSky({ weather = '', season, hour, manual, forest, city, date = '' } = {}) {
    if (known(manual)) return manual; // 名单还没取到时也先记着这张
    const night = hour < 6 || hour >= 19;
    if (/雷|暴风|storm/i.test(weather)) return night ? 'rain-night' : 'rain';
    if (/雪|snow/i.test(weather)) return night ? 'snow-night' : 'snow-day';
    if (/雨|rain/i.test(weather)) return night ? city ? 'rain-city' : 'rain-night' : forest ? 'rain-forest' : 'rain';
    // 同一天固定一张，重绘不跳。
    if (night) return [...date].reduce((n, c) => n + c.charCodeAt(0), 0) % 2 ? 'oil-peony' : 'heem-cup';
    if (/雾|mist|fog/i.test(weather)) return 'rain-forest';
    if (!/晴|阳光|sun|clear/i.test(weather)) return 'sun';
    if (hour >= 17) return 'cloud-window';
    return ({ 春: 'spring-petals', 夏: 'pool-sun-a', 秋: 'heem-wine' })[season] ?? 'sun';
}
