// 存档文件接到酒馆：走酒馆自带的用户文件接口；切后台、关页面、回前台时各做该做的事。
import { createSaveFiles } from '../storage/save-files.js';
import { utf8ToBase64 } from '../storage/basics.js';
import { newId } from './uuid.js';
import { createAccountOwner } from './account-owner.js';

const JOURNAL = 'bp-live-unsaved', WRITING = 'bp-live-writing';
const PATH = '/user/files/';

export function createTavernSave({ win, ctx }) {
    const request = async (url, options) => {
        const fetchFn = win.fetch ?? globalThis.fetch;
        if (typeof fetchFn !== 'function') throw new Error('当前环境不能读写用户文件');
        return fetchFn(url, { signal: AbortSignal.timeout(60_000), ...options });
    };
    const post = (url, body) => request(url, { method: 'POST', body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...(ctx().getRequestHeaders?.() ?? {}) } });
    let account;
    const resolveOwner = createAccountOwner({ lookup: () => request('/api/users/me', { credentials: 'same-origin', cache: 'no-store' }) });
    const checkOwner = async options => { account = await resolveOwner(options); };
    const journalKey = key => account === null ? key + ':single' : key + ':user:' + account;
    const io = {
        checkOwner,
        lock: win.navigator?.locks && (task => win.navigator.locks.request('bp-live-save', task)),
        noArchiveReclaim: !win.navigator?.locks,
        async get(name) {
            if (name !== 'bp-live-save.json') await checkOwner();
            const res = await request(PATH + name, { credentials: 'same-origin', cache: 'no-store' });
            if (res.ok) return res.text();
            if (res.status !== 404) throw new Error(`读取存档失败：${res.status}`);
            // 404 再向酒馆确认一次：真的没有才算没有，免得把别的故障当成新用户。
            const sure = await post('/api/files/verify', { urls: [PATH + name] });
            if (!sure.ok || (await sure.json())[PATH + name] !== false) throw new Error('读取存档失败：文件暂时取不到');
            return null;
        },
        async put(name, text) {
            await checkOwner();
            const res = await post('/api/files/upload', { name, data: utf8ToBase64(text) });
            if (!res.ok) throw new Error(`写入存档失败：${res.status}`);
        },
        async remove(name) {
            await checkOwner();
            const res = await post('/api/files/delete', { path: PATH + name });
            if (!res.ok && res.status !== 404) throw new Error(`清理旧存档失败：${res.status}`);
        },
    };
    const box = () => { try { return win.localStorage ?? null; } catch { return null; } };
    const page = newId();
    let revision = 0, slot;
    const prefix = () => JOURNAL + ':' + JSON.stringify(account) + ':';
    const journal = {
        page,
        read() {
            const rows = new Map();
            try {
                const storage = box(), start = prefix();
                const keys = Array.from({ length: storage?.length ?? 0 }, (_, i) => storage.key(i));
                for (const key of keys.filter(key => key?.startsWith(start)).sort()) {
                    try {
                        const text = storage.getItem(key);
                        if (text !== null) rows.set(key, JSON.parse(text));
                    } catch { /* 一份坏了，其他份照读 */ }
                }
            } catch { /* 浏览器不给用 */ }
            return rows;
        },
        write(value) {
            try {
                const storage = box();
                if (!storage) return;
                const next = prefix() + Date.now() + ':' + page + ':' + ++revision;
                storage.setItem(next, JSON.stringify({ ...value, page }));
                const previous = slot;
                slot = next;
                if (previous) journal.clear([previous]);
                return next;
            } catch { /* 写不下时保留上一份 */ }
        },
        /* 每次写入换键，恢复页从来不会删到别页随后写入的版本。 */
        clear(keys) {
            for (const key of keys) {
                try { box()?.removeItem(key); } catch { /* 浏览器不给用 */ }
            }
        },
        /** 正在写、还没写进索引的分块名。不带参数是读。 */
        writing(names) {
            try {
                const key = journalKey(WRITING);
                if (!names) return JSON.parse(box()?.getItem(key) ?? '[]');
                if (names.length) box()?.setItem(key, JSON.stringify(names)); else box()?.removeItem(key);
            } catch { /* 浏览器不给用 */ }
            return [];
        },
    };
    const listeners = new Set();
    let files = null, offs = [];

    const watch = () => {
        const doc = win.document;
        const quiet = task => { void task.catch(() => {}); }; // 失败已经由 onNotice 报过
        const leave = () => { files.keepUnsaved(); if (!files.quiet()) quiet(files.flush()); };
        const seen = () => { if (doc.visibilityState === 'hidden') leave(); else quiet(files.refresh()); };
        const focus = () => quiet(files.refresh());
        for (const [target, name, fn] of [[doc, 'visibilitychange', seen], [win, 'pagehide', leave], [win, 'focus', focus]]) {
            target?.addEventListener?.(name, fn);
            offs.push(() => target?.removeEventListener?.(name, fn));
        }
    };

    return {
        /** 开机读一次。 */
        async open({ version = '' } = {}) {
            files = createSaveFiles({ io, version, journal, onNotice: notice => { for (const fn of listeners) fn(notice); } });
            const result = await files.open();
            watch();
            return result;
        },
        deviceOwner: () => account,
        current: () => files?.current(),
        set(value) {
            if (!files) throw new Error('存档还没读进来');
            files.assertWritable();
            files.set(value);
        },
        flush: () => files?.flush() ?? Promise.resolve(),
        status: () => files.status(),
        restore: id => files.restore(id),
        suspend: () => files?.suspend() ?? Promise.resolve(),
        resume: () => files?.resume(),
        wipe: () => files.wipe(),
        onNotice(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        async close() {
            for (const off of offs.splice(0)) off();
            listeners.clear();
            await files?.close();
        },
    };
}
