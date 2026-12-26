import { createAccountOwner } from './account-owner.js';
// NovelAI 的 key 放哪：写进酒馆自己的密钥库（能存多把）；勾了「记住」再在这台设备的浏览器里留一份，方便直接连 NovelAI。
// 另外留一份 key 的指纹（SHA-256），由酒馆代发又要云端排队时用。记住的和指纹都按酒馆里那把的编号分开存，
// 切到哪把只认哪把。不进扩展设置、备份、日志和诊断。同一台设备换了酒馆账号，各用各的。
import { keyPrint } from '../transport/draw-queue/index.js';
import { newId } from './uuid.js';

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

const plain = value => value && typeof value === 'object' && !Array.isArray(value);
/** 存着的指纹表 { 编号: 指纹 }。早先只记一把时是 { id, hash }。 */
const printsOf = value => (plain(value) ? (typeof value.hash === 'string' ? { [value.id]: value.hash } : value) : {});
/** 记住的 key { 编号: key }。早先只记一把时是一串字，指纹对得上哪把就归哪把。 */
function keysOf(value, prints) {
    if (plain(value)) return value;
    const id = typeof value === 'string' && Object.keys(prints).find(item => prints[item] === keyPrint(value));
    return id === false || id === undefined ? {} : { [id]: value };
}

export function createTavernDrawKey({ win, headers }) {
    const memories = new Map();
    const post = (path, body, signal) => win.fetch(path, { method: 'POST', credentials: 'same-origin', signal,
        headers: { 'Content-Type': 'application/json', ...headers() }, body: JSON.stringify(body) });
    const owner = createAccountOwner({ allowSwitch: true, lookup: () => win.fetch('/api/users/me', {
        credentials: 'same-origin', cache: 'no-store', headers: headers(),
    }) });
    const slotName = async () => 'novelai:v2:' + JSON.stringify(await owner({ fresh: true }));
    const get = name => access(win, 'readonly', store => store.get(name));
    const put = (name, value) => access(win, 'readwrite', store => (Object.keys(value).length ? store.put(value, name) : store.delete(name)));
    /** 酒馆密钥库里的 NovelAI 几把。value 是打过码的（也可能没打码），只许取尾巴。 */
    async function secrets() {
        const res = await post('/api/secrets/read', {});
        if (!res.ok) throw new Error('读不到酒馆的密钥库，请稍后再试');
        const state = (await res.json())?.[SECRET];
        return Array.isArray(state) ? state : [];
    }
    const activeId = async () => (await secrets()).find(item => item.active)?.id ?? '';
    const known = async id => {
        const item = (await secrets()).find(row => row.id === id);
        if (!id || !item) throw new Error('这把 key 已经不在酒馆里了');
        return item;
    };
    async function change(path, body) {
        const res = await post('/api/secrets/' + path, { key: SECRET, ...body });
        if (!res.ok) throw new Error('酒馆没改成，请重试');
    }
    // 在手机里换过、删过 key 之后，喵喵记的指纹就不一定是现在这把了。
    const markSwitched = async () => put('switched:' + await slotName(), { at: 1 }).catch(() => {});
    async function remembered(name) {
        const prints = printsOf(await get('print:' + name));
        return { ...keysOf(await get(name), prints), ...memories.get(name) };
    }
    return {
        relay: true,
        /** 只认酒馆现在选中的那一把；这台设备没记住它就是空的。 */
        async deviceKey() {
            try {
                const name = await slotName(), id = await activeId();
                return id ? String((await remembered(name))[id] ?? '') : '';
            } catch { return ''; }
        },
        /** 酒馆密钥库里有没有。只看有没有，读不到内容。 */
        async inTavern() {
            const res = await post('/api/secrets/read', {});
            const state = res.ok ? (await res.json())?.[SECRET] : null;
            return Array.isArray(state) ? state.length > 0 : !!state;
        },
        /** 名字和尾巴三位，绝不带 key 本身。 */
        async list() {
            const rows = await secrets();
            // remembered 只说落盘的；没勾记住、只在本页内能直连的不算。
            const kept = await slotName().then(async name => keysOf(await get(name), printsOf(await get('print:' + name)))).catch(() => ({}));
            return rows.map(item => ({ id: item.id, name: String(item.label ?? ''), tail: String(item.value ?? '').slice(-3),
                active: !!item.active, remembered: !!kept[item.id] }));
        },
        async save(key, remember, label = '') {
            const name = await slotName().catch(() => null);
            const res = await post('/api/secrets/write', { key: SECRET, value: key, label: label || '蓝图 Live' });
            if (!res.ok) throw new Error('酒馆没存上这把 key，请重试');
            if (!name || name !== await slotName().catch(() => null)) {
                if (remember) throw new Error('已存进酒馆密钥库，暂时无法确认账号，这台设备没有记住');
                return;
            }
            const { id = '' } = await res.json().catch(() => null) ?? {};
            if (!id) return;
            const memory = { ...memories.get(name), [id]: key };
            memories.set(name, memory);
            const prints = printsOf(await get('print:' + name).catch(() => null));
            const keys = keysOf(await get(name).catch(() => null), prints);
            await put('print:' + name, { ...prints, [id]: keyPrint(key) }).catch(() => {}); // 没留成只是排不了队
            if (remember) keys[id] = key; else delete keys[id];
            await put(name, keys).catch(() => { if (remember) throw new Error('key 已存进酒馆，但这个浏览器不让记住它'); });
        },
        async use(id) {
            await known(id);
            await markSwitched();
            await change('rotate', { id });
            if (await activeId() !== id) throw new Error('酒馆没切过去，请重试');
        },
        async rename(id, label) {
            await known(id);
            await change('rename', { id, label });
        },
        async remove(id) {
            await known(id); // 酒馆删接口不带编号会删掉正在用的那把
            await markSwitched();
            await change('delete', { id });
            const name = await slotName();
            const prints = printsOf(await get('print:' + name)), keys = keysOf(await get(name), prints);
            const memory = { ...memories.get(name) };
            delete memory[id]; delete keys[id]; delete prints[id];
            memories.set(name, memory);
            await put(name, keys);
            await put('print:' + name, prints);
        },
        /** 酒馆现在用的那把 key 的指纹；认不得就交回空串。 */
        async print() {
            try {
                const name = await slotName(), prints = printsOf(await get('print:' + name)), id = await activeId();
                return prints[id] ?? '';
            } catch { return ''; }
        },
        /** 能不能拿喵喵记的指纹顶上：只有一把、也没在手机里换过删过才行。 */
        async mayGuess() {
            try { return (await secrets()).length <= 1 && !await get('switched:' + await slotName()); }
            catch { return false; }
        },
        /** 只忘掉这台设备上的，酒馆里的留给酒馆管。 */
        async forget() {
            const name = await slotName();
            memories.delete(name);
            await access(win, 'readwrite', store => store.delete(name));
        },
        /** 问酒馆现在那把 key 能不能用（酒馆自己去问 NovelAI）。 */
        async check(signal) {
            const res = await post('/api/novelai/status', {}, signal);
            const info = res.ok ? await res.json().catch(() => null) : null;
            if (!info || info.error) throw new Error(res.status === 400 ? '酒馆里没有 NovelAI 的 key' : '酒馆问了 NovelAI，这把 key 没通过');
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
    let state = null;
    async function read() {
        if (!state) {
            const saved = await get();
            state = typeof saved === 'string' && saved ? { active: '1', list: [{ id: '1', name: '', key: saved, keep: true }] }
                : { active: saved?.active ?? '', list: Array.isArray(saved?.list) ? saved.list.map(item => ({ ...item, keep: true })) : [] };
        }
        return state;
    }
    async function write(next) {
        state = next;
        const list = next.list.filter(item => item.keep).map(({ keep, ...item }) => item);
        await put(list.length ? { active: next.active, list } : '');
    }
    const found = async id => (await read()).list.find(item => item.id === id) ?? Promise.reject(new Error('这把 key 已经删掉了'));
    return {
        relay: false,
        async deviceKey() { const { list, active } = await read(); return list.find(item => item.id === active)?.key ?? ''; },
        inTavern: async () => false,
        async list() {
            const { list, active } = await read();
            return list.map(item => ({ id: item.id, name: item.name, tail: item.key.slice(-3), active: item.id === active, remembered: item.keep }));
        },
        async save(key, remember, name = '') {
            const { list } = await read();
            const old = list.find(item => item.key === key);
            const item = { id: old?.id ?? newId(), name: name || old?.name || '', key, keep: !!remember };
            await write({ active: item.id, list: old ? list.map(row => (row === old ? item : row)) : [...list, item] });
        },
        async use(id) { await found(id); await write({ ...state, active: id }); },
        async rename(id, name) { const item = await found(id); await write({ ...state, list: state.list.map(row => (row === item ? { ...item, name } : row)) }); },
        async remove(id) {
            await found(id);
            const list = state.list.filter(item => item.id !== id);
            await write({ list, active: state.active === id ? list[0]?.id ?? '' : state.active });
        },
        async forget() { await write({ active: '', list: [] }); },
    };
}
