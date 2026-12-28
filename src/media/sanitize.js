// 链接 / 图片源消毒（内核统一做，版式包只拿消毒后的结果）。
// 链接只放行 http(s)；图片只放行 https、酒馆站内相对路径、以及 png/jpeg/webp/gif 的 data URL（拒 svg，防脚本）。

import { isDrawPath } from './draw-path.js';

export function safeHttpUrl(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return '';
    try {
        const u = new URL(s);
        return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
    } catch { return ''; }
}

export function chatImageSrc(raw, allowLocalData = false) {
    const src = String(raw ?? '');
    return /^\/user\/files\/bp-live-img-[\w-]+\.(?:png|jpg|webp|gif)$/.test(src)
        || isDrawPath(src) || (allowLocalData && src.length <= 2800000 && DATA_IMG.test(src)) ? src : '';
}

const DATA_IMG = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const SITE_PATH = /^\/?(user\/|scripts\/extensions\/|img\/|characters\/|User Avatars\/|backgrounds\/|thumbnail\?)[^\s<>"'`\\]*$/;

export function safeImageSrc(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return '';
    if (DATA_IMG.test(s)) return s;
    if (SITE_PATH.test(s) && !s.includes('..')) return s.startsWith('/') ? s : `/${s}`;
    try {
        const u = new URL(s);
        return u.protocol === 'https:' ? u.href : '';
    } catch { return ''; }
}

/** 包根地址 + 文件名 → 图片源；文件名本身是完整地址时直接用。中文文件名按路径段编码。 */
export function joinPackSrc(baseUrl, file) {
    const f = String(file ?? '').trim();
    if (!f) return '';
    if (/^(https?:|data:|\/)/i.test(f)) return safeImageSrc(f);
    const base = String(baseUrl ?? '').trim();
    if (!base) return safeImageSrc(f);
    const joined = base.replace(/\/?$/, '/') + f.split('/').map(encodeURIComponent).join('/');
    return safeImageSrc(joined);
}
