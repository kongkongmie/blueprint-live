import { newId } from './uuid.js';
import { parseWebCard } from './web-card.js';
import { digestHex } from './account.js';
import { createWebDrawKey } from './draw-key.js';
import { compressModelImage } from '../media/model-image.js';

function imageData(win, blob) {
    return new Promise((resolve, reject) => {
        const reader = new win.FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

export async function createWebHost({ win = globalThis, onError = () => {} } = {}) {
    const db = await new Promise((resolve, reject) => {
        const request = win.indexedDB.open('blueprint-live-web', 1);
        request.onupgradeneeded = () => {
            for (const name of ['state', 'images', 'archive', 'lines']) request.result.createObjectStore(name);
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    let release;
    const writable = !!win.navigator.locks && await new Promise((resolve, reject) => {
        win.navigator.locks.request('blueprint-live-web-writer', { ifAvailable: true }, lock => {
            if (!lock) return resolve(false);
            return new Promise(done => { release = done; resolve(true); });
        }).catch(reject);
    });
    let persistenceRequested = false;
    function access(name, action, write = false) {
        if (write && !writable) return Promise.reject(new Error('当前标签页只读，请回到先打开的页面'));
        if (write && !persistenceRequested) {
            persistenceRequested = true;
            win.navigator.storage?.persist?.().catch(() => {});
        }
        return new Promise((resolve, reject) => {
            const tx = db.transaction(name, write ? 'readwrite' : 'readonly');
            tx.onabort = () => reject(tx.error ?? new Error('存储事务已中止'));
            try {
                const request = action(Array.isArray(name) ? tx : tx.objectStore(name));
                tx.oncomplete = () => resolve(request.result);
            } catch (error) {
                tx.abort();
                reject(error);
            }
        }).catch(error => {
            onError('本机存储失败，请检查剩余空间后重试');
            throw error;
        });
    }
    const get = (name, key) => access(name, store => store.get(key));
    const put = (name, key, value) => access(name, store => store.put(value, key), true);
    const imagePattern = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/i;
    const prefix = 'bp-image:';
    const { snapshot, images } = await access(['state', 'images'], tx => {
        const state = tx.objectStore('state').get('blueprintLive');
        const media = tx.objectStore('images').getAll(win.IDBKeyRange.bound(prefix, prefix + '\uffff'));
        const keys = tx.objectStore('images').getAllKeys(win.IDBKeyRange.bound(prefix, prefix + '\uffff'));
        return { get result() { return { snapshot: state.result, images: new Map(keys.result.map((key, index) => [key, media.result[index]])) }; } };
    });
    let imageCount = snapshot?.imageCount ?? 0;
    let settings = snapshot?.snapshot ?? snapshot ?? { enabled: true, appearance: { themePack: { appearance: { onlineAssets: false } } } };
    if (imageCount) {
        settings = JSON.parse(JSON.stringify(settings), (_, value) => value && typeof value === 'object'
            && Object.keys(value).length === 1 && Number.isSafeInteger(value.$liveImage)
            ? images.get(prefix + value.$liveImage) ?? '' : value);
    }
    const storage = {
        readOnly: !writable,
        estimate: () => win.navigator.storage?.estimate?.(),
        close() { release?.(); db.close(); },
    };
    if (!writable) onError('另一标签页已持有写锁，或浏览器不支持写锁。当前页面只读。');
    const noop = () => {};
    // 仅提供本地场次使用的操作，专属聊天能力由 capabilities 禁用。
    const lifeMeet = { idle: () => writable, draft: noop, prompt: noop, display: text => text };
    let mutateSettings;
    const cards = {
        remove: avatar => mutateSettings(draft => { delete draft.localCards?.[avatar]; }),
        async import(file) {
            const card = await parseWebCard(file);
            const avatar = newId(win.crypto);
            const avatarUrl = card.image ? await imageData(win, card.image) : '';
            await mutateSettings(draft => {
                (draft.localCards ??= {})[avatar] = { ...card.data, avatar, avatarUrl };
            });
            return { avatar, name: card.data.name };
        },
    };
    return {
        bindStore: store => { mutateSettings = store.mutateSettings; },
        about: () => ({ browser: String(win.navigator?.userAgent ?? '').slice(0, 200), window: `${win.innerWidth}×${win.innerHeight}` }),
        window: win, fetch: win.fetch.bind(win), storage, cards, lifeMeet,
        capabilities: { floor: false, storyInjection: false, preset: false, connectionProfiles: false, dedicatedMeet: false, localNovel: true, localMedia: true, localTools: true },
        eventTypes: {}, on: () => noop,
        getChatId: () => null, getChat: () => [], getVariable: () => '', setVariable: noop,
        setStoryPhonePrompt: noop,
        getUserName: () => '', getCurrentCharacter: () => null,
        readSettings: () => settings,
        async writeSettings(value) {
            if (!writable) throw new Error('当前标签页只读');
            const images = [];
            const snapshot = JSON.parse(JSON.stringify(value, (_, item) => {
                if (typeof item !== 'string' || !imagePattern.test(item)) return item;
                return { $liveImage: images.push(item) - 1 };
            }));
            await access(['state', 'images'], tx => {
                const media = tx.objectStore('images');
                images.forEach((image, index) => media.put(image, prefix + index));
                for (let index = images.length; index < imageCount; index++) media.delete(prefix + index);
                return tx.objectStore('state').put({ snapshot, imageCount: images.length }, 'blueprintLive');
            }, true);
            imageCount = images.length;
            settings = value;
        },
        readChatState: () => null,
        writeChatState: async () => { throw new Error('当前宿主没有正文聊天'); },
        async listCards() {
            return Object.values(settings.localCards ?? {}).map(({ name, avatar, avatarUrl }) => ({ name, avatar, avatarUrl }));
        },
        async readCard(avatar) {
            const card = Object.hasOwn(settings.localCards ?? {}, avatar) && settings.localCards[avatar];
            if (!card) throw new Error('角色卡不存在');
            return structuredClone(card);
        },
        async readModelImage(src, maxBytes, signal, { hash = false } = {}) {
            if (src.length > 2800000 || !imagePattern.test(src)) throw new Error('本机图片格式或大小无效');
            const blob = await (await win.fetch(src, { signal })).blob();
            const image = await compressModelImage(blob, maxBytes, signal, win);
            if (!hash) return image;
            return { ...image, hash: await digestHex(new Uint8Array(await blob.arrayBuffer()), win.crypto) };
        },
        async writeArchiveShard(name, value) {
            await put('archive', name, value);
            return { fileRef: '/user/files/' + name };
        },
        readArchiveShard: ref => get('archive', ref.split('/').pop()),
        deleteArchiveShard: ref => access('archive', store => store.delete(ref.split('/').pop()), true),
        drawKey: createWebDrawKey({ get: () => get('lines', 'novelai'), put: value => put('lines', 'novelai', value) }),
        lineStorage: { get: () => get('lines', 'config'), put: value => put('lines', 'config', value) },
    };
}
