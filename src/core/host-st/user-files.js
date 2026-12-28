import { utf8ToBase64 } from '../../storage/basics.js';
import { SHARD_FILE_RE, validateShardFileRef } from '../../storage/archive.js';
import { DRAW_FOLDER, DRAW_NAME, DRAW_PATH } from '../../media/draw-path.js';
import { chatImageSrc } from '../../media/sanitize.js';
import { digestHex } from '../account.js';
import { compressModelImage } from '../../media/model-image.js';
import { FONT_FILE } from '../../ui/theme.js';

export function createUserFiles({ ctx, win }) {
    return {
        async uploadUserFile(name, data) {
            if (!/^bp-live-(?:avatar-[A-Za-z0-9._-]+|(?:img|bg)-[A-Za-z0-9_-]+)\.(?:png|jpg|webp|gif)$/.test(name)) throw new Error('图片文件名无效');
            const fetchFn = win.fetch ?? globalThis.fetch;
            if (typeof fetchFn !== 'function') throw new Error('当前环境无法上传图片');
            const headers = { 'Content-Type': 'application/json', ...(ctx().getRequestHeaders?.() ?? {}) };
            // 只有新生图走媒体目录；普通上传、头像和背景仍走原接口。
            if (DRAW_NAME.test(name)) {
                const format = name.split('.').at(-1);
                const res = await fetchFn('/api/images/upload', { method: 'POST', headers,
                    body: JSON.stringify({ image: data, format, filename: name, ch_name: DRAW_FOLDER }) });
                if (res?.ok) {
                    const path = String((await res.json())?.path ?? '');
                    const normalized = path.startsWith('/') ? path : '/' + path;
                    if (normalized !== DRAW_PATH + name) throw new Error('生图上传返回路径无效');
                    return normalized;
                }
                // 旧酒馆没有这个接口时继续用原目录；其他错误不二次写入。
                if (![404, 405, 501].includes(res?.status)) throw new Error('生图上传失败');
            }
            const res = await fetchFn('/api/files/upload', { method: 'POST', headers, body: JSON.stringify({ name, data }) });
            if (!res?.ok) throw new Error('上传图片失败');
            const path = String((await res.json())?.path ?? '');
            const normalized = path.startsWith('/') ? path : `/${path}`;
            if (normalized !== `/user/files/${name}`) throw new Error('上传图片返回路径无效');
            return normalized;
        },
        async saveFontFile(name, file) {
            const data = await new Promise((resolve, reject) => {
                const reader = new win.FileReader();
                reader.onload = () => resolve(String(reader.result).split(',')[1]);
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(file);
            });
            const headers = { 'Content-Type': 'application/json', ...(ctx().getRequestHeaders?.() ?? {}) };
            const res = await win.fetch('/api/files/upload', { method: 'POST', headers, body: JSON.stringify({ name, data }) });
            if (!res.ok) throw new Error(`字体没存进去（${res.status}）`);
            return `/user/files/${name}`;
        },
        async removeFontFile(path) {
            if (!FONT_FILE.test(path)) return;
            const headers = { 'Content-Type': 'application/json', ...(ctx().getRequestHeaders?.() ?? {}) };
            await win.fetch('/api/files/delete', { method: 'POST', headers, body: JSON.stringify({ path }) });
        },
        async readBackupImage(path) {
            const response = await (win.fetch ?? globalThis.fetch)(path, { signal: AbortSignal.timeout(15000), redirect: 'error' });
            if (!response.ok) return '';
            const blob = await response.blob();
            if (blob.size > 8 * 1024 * 1024 || !/^image\/(png|jpeg|webp|gif)$/.test(blob.type)) return '';
            return new Promise((resolve, reject) => {
                const reader = new win.FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(blob);
            });
        },
        async readModelImage(src, maxBytes, signal, { hash = false } = {}) {
            const path = chatImageSrc(src, true);
            if (!path) throw new Error('图片文件名无效');
            const readSignal = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
            const res = await (win.fetch ?? globalThis.fetch)(path, { signal: readSignal, credentials: 'same-origin', redirect: 'error' });
            if (!res.ok) throw new Error('图片文件读取失败');
            const blob = await res.blob();
            if (blob.size > 2 * 1024 * 1024 || !/^image\/(png|jpeg|webp|gif)$/.test(blob.type)) throw new Error('图片文件格式或大小无效');
            signal.throwIfAborted();
            const image = await compressModelImage(blob, maxBytes, signal, win);
            if (!hash) return image;
            return { ...image, hash: await digestHex(new Uint8Array(await blob.arrayBuffer()), win.crypto) };
        },
        /** 会话归档分片写入：POST /api/files/upload（扁平文件名，禁用目录斜杠）。 */
        async writeArchiveShard(fileName, payload) {
            const clean = String(fileName ?? '');
            if (!SHARD_FILE_RE.test(clean)) throw new TypeError(`非法分片文件名：${clean}`);
            const fetchFn = win.fetch ?? globalThis.fetch;
            if (typeof fetchFn !== 'function') throw new Error('当前环境无法写入用户文件');
            const c = ctx();
            const headers = { 'Content-Type': 'application/json', ...(c.getRequestHeaders?.() ?? {}) };
            const data = utf8ToBase64(JSON.stringify(payload));
            const res = await fetchFn('/api/files/upload', { method: 'POST', headers, body: JSON.stringify({ name: clean, data }) });
            if (!res?.ok) throw new Error(`写入归档分片失败：${res?.status ?? 'network'}`);
            let rawPath = '';
            try { rawPath = String((await res.json())?.path ?? ''); } catch { rawPath = ''; }
            const norm = rawPath ? (rawPath.startsWith('/') ? rawPath : `/${rawPath}`) : `/user/files/${clean}`;
            return { fileRef: validateShardFileRef(norm) };
        },
        /** 按需回读历史归档分片（GET /user/files/<name>）。 */
        async readArchiveShard(fileRef) {
            const ref = validateShardFileRef(fileRef);
            const fetchFn = win.fetch ?? globalThis.fetch;
            if (typeof fetchFn !== 'function') throw new Error('当前环境无法读取用户文件');
            const res = await fetchFn(ref, { method: 'GET', credentials: 'same-origin' });
            if (!res?.ok) throw new Error(`读取归档分片失败：${res?.status ?? 'network'}`);
            return res.json();
        },
        /** 删除联系人时清理独占历史分片（404 视为已不存在）。 */
        async deleteArchiveShard(fileRef) {
            const ref = validateShardFileRef(fileRef);
            const fetchFn = win.fetch ?? globalThis.fetch;
            if (typeof fetchFn !== 'function') throw new Error('当前环境无法删除用户文件');
            const c = ctx();
            const headers = { 'Content-Type': 'application/json', ...(c.getRequestHeaders?.() ?? {}) };
            const res = await fetchFn('/api/files/delete', { method: 'POST', headers, body: JSON.stringify({ path: ref }) });
            if (res?.ok || res?.status === 404) return true;
            throw new Error(`删除归档分片失败：${res?.status ?? 'network'}`);
        },
    };
}
