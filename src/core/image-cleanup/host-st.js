import { INDEX_FILE } from '../../storage/save-files.js';
import { validateShardFileRef } from '../../storage/archive.js';
import { filePath, imageFilePath, isOwnedImage, readJson } from './refs.js';

import { DRAW_FOLDER, DRAW_NAME, isDrawFileKey } from '../../media/draw-path.js';

const nameSafe = name => typeof name === 'string' && /^[^/\\\u0000-\u001f]+$/.test(name) && name !== '.' && name !== '..';
const partSafe = name => /^bp-live-save-[\w-]+\.json$/.test(name);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const bad = category => new Error(category + '读不全，先不清理');

export function createTavernImageCleanup({ win, ctx }) {
    async function request(url, options = {}) {
        try {
            return await (win.fetch ?? globalThis.fetch)(url, { credentials: 'same-origin', cache: 'no-store', redirect: 'error',
                signal: AbortSignal.timeout(60_000), ...options });
        } catch { throw new Error('酒馆文件请求没完成，请重新扫描'); }
    }
    const post = (url, body = {}) => request(url, { method: 'POST', headers: {
        'Content-Type': 'application/json', ...(ctx().getRequestHeaders?.() ?? {}),
    }, body: JSON.stringify(body) });
    async function json(url, body, label) {
        const res = await post(url, body);
        if (!res.ok) throw bad(label);
        return readJson(await res.text(), label);
    }
    async function read(name) {
        const path = filePath(encodeURIComponent(name));
        const response = await request(path);
        if (!response.ok) throw bad('有用户文件');
        return response.text();
    }
    async function indexText() {
        const path = filePath(INDEX_FILE), response = await request(path);
        if (response.ok) return response.text();
        if (response.status === 404 && (await json('/api/files/verify', { urls: [path] }, '存档索引'))?.[path] === false) return null;
        throw bad('存档索引');
    }

    return {
        imageCleanup: {
            currentChat() {
                const c = ctx();
                return [c.chat, c.chatMetadata, c.extensionSettings?.blueprintLive];
            },
            async snapshot() {
                const label = '酒馆文件列表';
                const { report, token } = await json('/api/data-maid/report', {}, label) ?? {};
                const allLists = ['files', 'chats', 'groupChats', 'chatBackups', 'settingsBackups'];
                if (!token || !allLists.every(key => Array.isArray(report?.[key]) && report[key].every(file =>
                    nameSafe(file?.name) && Number.isSafeInteger(file.size) && file.size >= 0
                    && Number.isFinite(file.mtime) && typeof file.hash === 'string'))) throw bad(label);
                const view = async (item, kind, lines) => {
                    const res = await request('/api/data-maid/view?' + new URLSearchParams({ token, hash: item.hash }));
                    if (!res.ok) throw bad(kind);
                    return readJson(await res.text(), kind, lines);
                };
                return {
                    files: [...report.files, ...(Array.isArray(report.images) ? report.images.filter(file =>
                        file?.parent === DRAW_FOLDER && DRAW_NAME.test(file.name) && Number.isSafeInteger(file.size)
                        && file.size >= 0 && Number.isFinite(file.mtime) && typeof file.hash === 'string').map(file =>
                        ({ ...file, name: DRAW_FOLDER + '/' + file.name })) : [])],
                    close: () => post('/api/data-maid/finalize', { token }).catch(() => {}),
                    readShard: async ref => readJson(await read(validateShardFileRef(ref).split('/').at(-1)), '有归档分片'),
                    async readSaves(add, stopped) {
                        const original = await indexText(), seen = new Set([INDEX_FILE]);
                        const sources = [
                            ...report.files.filter(({ name }) => /\.(json|jsonl)(?:\.bak)?$/i.test(name)
                                || /^bp-live-.*\.(?:bak|backup)$/i.test(name)).map(item => ({ item, inFiles: true })),
                            ...report.settingsBackups.map(item => ({ item, inFiles: false })),
                        ];
                        let owned = {};
                        async function readParts(index, active) {
                            if (index?.kind !== 'blueprint-live-save' || ![1, 2].includes(index.version) || !Array.isArray(index.past)) throw bad('存档索引');
                            const parts = [index.parts, ...index.past.map(item => item?.parts)];
                            if (!parts.every(part => object(part) && partSafe(part.main) && Object.values(part).every(partSafe))
                                || (index.trash != null && (!object(index.trash) || !Object.keys(index.trash).every(partSafe)))) throw bad('存档分块目录');
                            for (const name of new Set([...parts.flatMap(Object.values), ...Object.keys(index.trash ?? {})])) {
                                if (seen.has(name)) continue;
                                stopped();
                                const value = readJson(await read(name), '有存档分块');
                                if (!object(value)) throw bad('有存档分块');
                                if (active && name === index.parts.main) owned = object(value.drawImageFiles) ? value.drawImageFiles : {};
                                add(value);
                                seen.add(name);
                            }
                        }
                        if (original !== null) await readParts(readJson(original, '存档索引'), true);
                        for (const { item, inFiles } of sources) {
                            if (inFiles && seen.has(item.name)) continue;
                            stopped();
                            const value = await view(item, '有存档或旧备份', /\.jsonl(?:\.bak)?$/i.test(item.name));
                            if (inFiles) seen.add(item.name);
                            if (value?.kind === 'blueprint-live-save') await readParts(value, false);
                            add(value);
                        }
                        return { owned, async check() {
                            if (await indexText() !== original) throw new Error('线上存档刚有变动，请重新扫描');
                        } };
                    },
                    async readChats(add, stopped) {
                        const category = '有正文聊天或聊天备份';
                        async function chat(file, extra) {
                            stopped();
                            if (!nameSafe(file) || !file.endsWith('.jsonl')) throw bad(category);
                            // get 接口会跳过坏行。原样导出 JSONL 才能发现损坏的楼层。
                            const { result } = await json('/api/chats/export', { file, format: 'jsonl', ...extra }, category) ?? {};
                            add(readJson(result, category, true));
                        }
                        const cards = await json('/api/characters/all', { shallow: true }, '角色列表');
                        if (!Array.isArray(cards)) throw bad('角色列表');
                        for (const { avatar } of cards) {
                            stopped();
                            if (!nameSafe(avatar)) throw bad('角色列表');
                            const list = await json('/api/characters/chats', { avatar_url: avatar, simple: true }, '正文聊天列表');
                            // 酒馆对没有聊天目录的角色返回 error:true，无法区分读目录失败。
                            if (!Array.isArray(list)) throw bad('正文聊天列表');
                            for (const item of list) await chat(item?.file_name, { avatar_url: avatar, is_group: false });
                        }
                        const groups = await json('/api/groups/all', {}, '群聊列表');
                        if (!Array.isArray(groups)) throw bad('群聊列表');
                        const ids = new Set();
                        for (const group of groups) {
                            if (!Array.isArray(group?.chats)) throw bad('群聊列表');
                            for (const id of [...group.chats, ...(group.chat_id ? [group.chat_id] : [])]) {
                                if (!nameSafe(id)) throw bad('群聊列表');
                                ids.add(id);
                            }
                        }
                        for (const id of ids) await chat(id + '.jsonl', { is_group: true });
                        for (const item of [...report.chats, ...report.groupChats, ...report.chatBackups]) {
                            stopped();
                            add(await view(item, category, true));
                        }
                    },
                };
            },
            async remove(name) {
                if (!isOwnedImage(name)) throw new Error('图片归属无法确认');
                const res = await post(isDrawFileKey(name) ? '/api/images/delete' : '/api/files/delete', { path: imageFilePath(name) });
                if (!res.ok) throw new Error('有一张没删掉，请重新扫描');
            },
        },
        async backupImageSize(path) {
            const res = await request(path, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
            const size = Number(res.headers.get('content-length'));
            const type = res.headers.get('content-type');
            return res.ok && Number.isSafeInteger(size) && size > 0 && size <= 8 * 1024 * 1024
                && /^image\/(png|jpeg|webp|gif)$/.test(type) ? 4 * Math.ceil(size / 3) + ('data:' + type + ';base64,').length : 0;
        },
    };
}
