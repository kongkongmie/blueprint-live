// 存相对文件名，不让图库或主题包指定域名。数组整体替换，清除覆盖后旧键不会被递归合并回来。
const file = s => typeof s === 'string' && /^[\p{L}\p{N}_ -]{1,100}\.(?:webp|png|jpe?g)$/iu.test(s) ? s : '';
// live: 版式包自己画的（不联网）；sky: 素材库的窗景。内核只认记号，长相由版式包定。
const drawn = s => typeof s === 'string' && /^live:[a-z0-9-]{1,40}$/.test(s) ? s : '';
const sky = s => typeof s === 'string' && /^sky:[a-z0-9-]{1,40}$/.test(s) ? s : '';
const site = s => typeof s === 'string' && (/^\/user\/files\/bp-live-bg-[\w-]+\.(?:webp|png|jpg|gif)$/.test(s) ||
    (s.length < 360000 && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+=*$/i.test(s))) ? s : '';
export function parseGallery(raw, cover = false) {
    if (raw?.version !== 1 || !Array.isArray(raw.items)) return [];
    return raw.items.flatMap(item => {
        const source = file(cover ? item?.cover : item?.wallpaper);
        const title = typeof item?.title === 'string' && item.title.trim().slice(0, 40);
        return source && title ? [{ title, source }] : [];
    });
}
const clamp = (n, max, fallback) => Number.isFinite(n) ? Math.min(max, Math.max(0, Math.round(n))) : fallback;
export function cleanBackgrounds(list) {
    if (!Array.isArray(list)) return [];
    return list.flatMap(item => {
        const { target, source, mask, blur } = item ?? {};
        if (typeof target !== 'string' || !/^(?:home|cover|chat(?::.+)?)$/.test(target) || !(file(source) || site(source) || drawn(source) || sky(source))) return [];
        return [{ target, source, mask: clamp(mask, 95, 55), blur: clamp(blur, 18, 0) }];
    });
}
export function backgroundFor(list, target, online) {
    const pick = key => cleanBackgrounds(list).find(b => b.target === key && (online || site(b.source) || drawn(b.source)));
    return pick(target) || (target.startsWith('chat:') ? pick('chat') : undefined);
}
