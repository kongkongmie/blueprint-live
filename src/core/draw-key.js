import { createAccountOwner } from './account-owner.js';
// NovelAI 的 key 放哪：写进酒馆自己的密钥库；勾了「记住」再在这台设备的浏览器里留一份，方便直接连 NovelAI。
// 另外留一份 key 的指纹（SHA-256），由酒馆代发又要云端排队时用。
// 不进扩展设置、备份、日志和诊断。同一台设备换了酒馆账号，各用各的。
import { keyPrint } from '../transport/draw-queue/index.js';

const DB = 'blueprint-live-device', STORE = 'keys', SECRET = 'api_key_novel';

function openStore(win) {
    return new Promise((resolve, reject) => {
        const request = win.indexedDB.open(DB, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}
async function access(win, mode, action) {
    const db = await openStore(win);
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, mode), request = action(tx.objectStore(STORE));
            tx.oncomplete = () => resolve(request.result);
            tx.onabort = tx.onerror = () => reject(tx.error);
        });
    } finally { db.close(); }
}

export function createTavernDrawKey({ win, headers }) {
    const memories = new Map();
    const post = (path, body, signal) => win.fetch(path, { method: 'POST', credentials: 'same-origin', signal,
        headers: { 'Content-Type': 'application/json', ...headers() }, body: JSON.stringify(body) });
    const owner = createAccountOwner({ allowSwitch: true, lookup: () => win.fetch('/api/users/me', {
        credentials: 'same-origin', cache: 'no-store', headers: headers(),
    }) });
    const slotName = async () => 'novelai:v2:' + JSON.stringify(await owner({ fresh: true }));
    return {
        relay: true,
        async deviceKey() {
            try {
                const name = await slotName();
                return memories.get(name) ?? String(await access(win, 'readonly', store => store.get(name)) ?? '');
            } catch { return ''; }
        },
        /** 酒馆密钥库里有没有。只看有没有，读不到内容。 */
        async inTavern() {
            const res = await post('/api/secrets/read', {});
            const state = res.ok ? (await res.json())?.[SECRET] : null;
            return Array.isArray(state) ? state.length > 0 : !!state;
        },
        async save(key, remember) {
            const name = await slotName().catch(() => null);
            const res = await post('/api/secrets/write', { key: SECRET, value: key, label: '蓝图 Live' });
            if (!res.ok) throw new Error('酒馆没存上这把 key，请重试');
            if (!name || name !== await slotName().catch(() => null)) {
                if (remember) throw new Error('已存进酒馆密钥库，暂时无法确认账号，这台设备没有记住');
                return;
            }
            memories.set(name, key);
            const { id = '' } = await res.json().catch(() => null) ?? {};
            await access(win, 'readwrite', store => store.put({ id, hash: keyPrint(key) }, 'print:' + name)).catch(() => {}); // 没留成只是排不了队
            await access(win, 'readwrite', store => remember ? store.put(key, name) : store.delete(name))
                .catch(() => { if (remember) throw new Error('key 已存进酒馆，但这个浏览器不让记住它'); });
        },
        /** 酒馆现在用的那把 key 的指纹；在别处换过 key 就认不得了，交回空串。 */
        async print() {
            try {
                const name = await slotName();
                const kept = await access(win, 'readonly', store => store.get('print:' + name)), res = await post('/api/secrets/read', {});
                const state = (await res.json())?.[SECRET], active = Array.isArray(state) ? state.find(item => item.active)?.id : '';
                return kept && kept.id === (active ?? '') ? kept.hash : '';
            } catch { return ''; }
        },
        /** 只忘掉这台设备上的，酒馆里的留给酒馆管。 */
        async forget() {
            const name = await slotName();
            memories.delete(name);
            await access(win, 'readwrite', store => store.delete(name));
        },
        async send(body, signal) {
            const res = await post('/api/novelai/generate-image', body, signal);
            if (!res.ok) throw Object.assign(new Error(res.status === 400 ? '酒馆里没有 NovelAI 的 key' : '酒馆代发没有成功，原因写在酒馆的后台窗口里'), { status: res.status });
            return res.text();
        },
    };
}

/** 独立网页版：和接口线路放在同一个本机仓库里，不进快照，也不进备份。 */
export function createWebDrawKey({ get, put }) {
    let memory = '';
    return {
        relay: false,
        async deviceKey() { return memory ||= String(await get() ?? ''); },
        inTavern: async () => false,
        async save(key, remember) { memory = key; await put(remember ? key : ''); },
        async forget() { memory = ''; await put(''); },
    };
}
