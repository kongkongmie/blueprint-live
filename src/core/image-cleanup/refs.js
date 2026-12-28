import { extractShardMessages, validateShardFileRef } from '../../storage/archive.js';
import { DRAW_PATH, DRAW_FOLDER, isDrawFileKey } from '../../media/draw-path.js';

export const IMAGE_NAME = /^bp-live-(?:img|avatar-box)-[\w.-]+\.(?:png|jpg|webp|gif)$/i;
export const OWNED_NAME = /^bp-live-(?:img-life-draw|img-bubble|avatar-box)-\d+-[a-z0-9]{1,8}\.(?:png|jpg|webp|gif)$/;
export const isOwnedImage = name => OWNED_NAME.test(name) || isDrawFileKey(name);
export const isImageFile = name => IMAGE_NAME.test(name) || isDrawFileKey(name);
export const imageBaseName = name => name.split('/').at(-1).toLowerCase();
export const imageFilePath = name => isDrawFileKey(name) ? DRAW_PATH + name.slice(DRAW_FOLDER.length + 1) : filePath(name);
export const filePath = name => '/user/files/' + name;

export function readJson(text, label, lines = false) {
    try {
        if (typeof text !== 'string' || !text.trim()) throw new Error();
        return lines ? text.trim().split(/\r?\n/).filter(line => line.trim()).map(line => {
            const row = JSON.parse(line);
            if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error();
            return row;
        }) : parsedObject(text);
    } catch { throw new Error(label + '读不全，先不清理'); }
}

function parsedObject(text) {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object') throw new Error();
    return value;
}

export function collectReferences() {
    const images = new Set(), shards = new Set();
    function add(root) {
        const pending = [root], visited = new WeakSet();
        while (pending.length) {
            const value = pending.pop();
            if (typeof value === 'string') {
                if (value.startsWith('data:image/')) continue;
                let raw = value;
                raw = raw.replace(/%([0-7][0-9a-f])/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
                for (const [name] of raw.matchAll(/bp-live-(?:img|avatar-box)-[\w.-]+?\.(?:png|jpg|webp|gif)(?![\w-])/gi)) images.add(name.toLowerCase());
                if (/^\s*[\[{]/.test(raw) && /archiveShards|bp-live|\\u00/i.test(raw)) {
                    try { pending.push(JSON.parse(raw)); } catch { /* 也可能只是正文 */ }
                }
            } else if (value && typeof value === 'object' && !visited.has(value)) {
                visited.add(value);
                if (value.kind === 'blueprint-live-device') {
                    if (!Array.isArray(value.backups)) throw new Error('有旧备份读不全，先不清理');
                    for (const backup of value.backups) pending.push(readJson(backup, '有旧备份里的人生'));
                }
                for (const [key, child] of Object.entries(value)) {
                    if (key === 'drawImageFiles' || (key === 'backups' && value.kind === 'blueprint-live-device')) continue;
                    if (key.toLowerCase().includes('bp-live-img-')) pending.push(key);
                    if (key === 'archiveShards') {
                        if (!Array.isArray(child)) throw new Error('归档分片目录读不全');
                        for (const shard of child) {
                            if (shard?.content != null) {
                                if (!extractShardMessages(shard.content)) throw new Error('备份的归档分片读不全');
                            } else shards.add(validateShardFileRef(shard?.fileRef));
                        }
                    }
                    pending.push(child);
                }
            }
        }
    }
    async function readShards(read) {
        for (const ref of shards) {
            const content = await read(ref);
            if (!extractShardMessages(content)) throw new Error('有归档分片读不全，先不清理');
            add(content);
        }
    }
    return { images, add, readShards };
}
