// 存储：全局设置 + 聊天状态，各自一条串行写队列。
// - 读：返回深冻结的只读快照；host 里的原始对象换了（切聊天 / 重载）会自动重读。
// - 写：mutate(fn) 把同一时刻排队的多个修改合并成一次落盘；落盘失败 = 内存仍是旧快照（失败保旧），
//   失败草稿留在 pending 里，用户确认后才能 retryPending（基线变了就拒绝，严禁盲目覆盖）。
// host 约定（见 core/host-st.js）：
//   readSettings() / writeSettings(obj)        同步或异步；失败须抛错并自行还原
//   getChatId() / readChatState(id) / writeChatState(id, obj)
import { storyChatKey } from '../core/story-chat-key.js';
import { LiveError } from '../core/errors.js';
import { deepFreeze, normalizeChatState, normalizeSettings } from './schema.js';
import { currentHome, selectSaves } from './contact-saves.js';

export function createStore({ host, onEvent = () => {}, logger = console, guardSession = () => {} } = {}) {
    const targets = new Map();
    let closed = false;
    let lifeId = null;
    const chatKey = () => storyChatKey(host.getHomeChatRef?.()) ?? host.getChatId?.();
    const switched = () => new LiveError('storage', '聊天已切换，本次操作已放弃');

    function makeTarget(key, { read, write, normalize, guard, normalizeOnWrite = false }) {
        const t = { key, committed: null, rawRef: undefined, rev: 0, pending: null, tasks: [], running: null };

        function load() {
            const raw = read();
            const scope = key === 'settings' ? chatKey() : null;
            if (t.committed && raw === t.rawRef && t.scope === scope) return t.committed;
            t.scope = scope;
            t.rawRef = raw;
            const value = normalize(raw);
            if (key === 'settings') {
                const home = currentHome(host);
                selectSaves(value.phone, home, home && host.getChatMetadata?.(home.chatId)?.main_chat);
            }
            t.committed = deepFreeze(value);
            t.rev++;
            return t.committed;
        }

        async function commitBatch(batch) {
            try { guardSession(); guard?.(); } catch (error) { for (const task of batch) task.reject(error); return; }
            const base = load();
            const scope = t.scope;
            const fresh = () => structuredClone(base);
            let draft = fresh();
            const ok = [];
            for (const task of batch) {
                try { task.result = task.fn(draft); ok.push(task); } catch (error) {
                    task.reject(error);
                    draft = fresh(); // 出错的修改可能改了一半：丢弃，重放成功的
                    for (const prev of ok) prev.result = prev.fn(draft);
                }
            }
            if (!ok.length) return;
            if (normalizeOnWrite) draft = normalize(draft);
            try {
                guardSession();
                guard?.();
                await write(draft);
                guardSession();
            } catch (cause) {
                if (cause?.code === 'LIVE_FROZEN') { for (const task of ok) task.reject(cause); return; }
                const error = cause instanceof LiveError ? cause : new LiveError('storage', `保存失败：${cause?.message ?? cause}`, { cause });
                t.pending = { draft, error, baseRev: t.rev };
                onEvent('storage:error', { key, error });
                logger.warn?.('[蓝图Live] 保存失败，已保留旧快照', cause);
                for (const task of ok) task.reject(error);
                return;
            }
            t.scope = scope;
            t.rawRef = draft; // host 里现在放的就是这个对象
            t.committed = deepFreeze(draft);
            t.rev++;
            t.pending = null;
            onEvent('storage:saved', { key });
            for (const task of ok) task.resolve(task.result);
        }

        async function drain() {
            try { while (t.tasks.length) await commitBatch(t.tasks.splice(0)); } finally { t.running = null; } // 同步清标记：不留「循环已退出但仍显示在跑」的缝
        }

        return {
            get: load,
            mutate(fn) {
                try { guardSession(); } catch (error) { return Promise.reject(error); }
                if (closed) return Promise.reject(new LiveError('storage', '存储已关闭'));
                return new Promise((resolve, reject) => {
                    t.tasks.push({ fn, resolve, reject });
                    if (!t.running) t.running = host.storage ? Promise.resolve().then(drain) : drain();
                });
            },
            flush: () => t.running ?? Promise.resolve(),
            getPending: () => t.pending,
            discardPending() { t.pending = null; },
            async retryPending() {
                guardSession();
                const p = t.pending;
                if (!p) return false;
                if (p.baseRev !== t.rev) { t.pending = null; throw new LiveError('storage', '存档已在别处更新，已放弃旧的待保存内容，请重读后再操作'); }
                guard?.();
                await write(p.draft);
                guardSession();
                t.rawRef = p.draft;
                t.committed = deepFreeze(p.draft);
                t.rev++;
                t.pending = null;
                onEvent('storage:saved', { key });
                return true;
            },
            invalidate() { t.committed = null; t.rawRef = undefined; },
        };
    }

    const settings = makeTarget('settings', {
        read: () => host.readSettings(),
        write: draft => host.writeSettings(draft),
        normalize: normalizeSettings,
        normalizeOnWrite: true,
    });

    function chatTarget(chatId) {
        if (chatId == null) throw new LiveError('storage', '当前没有打开的聊天');
        const identity = chatKey();
        const key = `chat:${identity}`;
        let t = targets.get(key);
        if (!t) {
            t = makeTarget(key, {
                read: () => host.readChatState(chatId),
                write: draft => host.writeChatState(chatId, draft, identity),
                normalize: normalizeChatState,
                // 排到队时聊天已切走：拒绝写，旧快照保持原样
                guard: () => { if (host.getChatId() !== chatId || chatKey() !== identity) throw switched(); },
            });
            targets.set(key, t);
        }
        return t;
    }

    function phoneAt(id) {
        const value = settings.get();
        return id === 'brain' ? value.brain : id == null ? value.phone : value.lives?.[id]?.phone;
    }

    function scoped(id = lifeId) {
        return {
            getPhoneState: () => phoneAt(id),
            getChatId: () => id ?? host.getChatId?.(),
            getChatKey: () => id ?? chatKey(),
            getChatState: () => id === 'brain' ? phoneAt(id)?.chat : settings.get().lives?.[id]?.chat,
            mutatePhone(fn) {
                const identity = chatKey();
                return settings.mutate(s => {
                    if (id === 'brain') return s.brain ? fn(s.brain, s) : undefined;
                    if (id != null) {
                        const life = s.lives?.[id];
                        return life ? fn(life.phone, s) : undefined;
                    }
                    if (chatKey() !== identity) throw switched();
                    return fn(s.phone, s);
                });
            },
            mutateChat(fn) {
                return settings.mutate(s => {
                    const life = s.lives?.[id];
                    const chat = id === 'brain' ? s.brain?.chat : life?.chat;
                    return chat ? fn(chat) : undefined;
                });
            },
        };
    }

    return {
        getLifeId: () => lifeId,
        selectLife(id) { lifeId = id; },
        scoped,
        story: {
            ...scoped(null),
            mutateSettings: settings.mutate,
            getChatState: (chatId = host.getChatId()) => chatTarget(chatId).get(),
            mutateChat: (fn, chatId = host.getChatId()) => chatTarget(chatId).mutate(fn),
        },
        getSettings: () => settings.get(),
        patchSettings(patch) {
            const apply = typeof patch === 'function' ? patch : draft => mergeInto(draft, patch);
            return settings.mutate(apply).then(() => settings.get());
        },
        mutateSettings: fn => settings.mutate(fn),
        getPhoneState: () => phoneAt(lifeId),
        flushPhone: settings.flush,
        mutatePhone: fn => scoped().mutatePhone(fn),
        getChatId: () => lifeId ?? host.getChatId(),
        /** 卡或群 + 聊天号。同名聊天靠它分清，跨等待的操作都拿它核对。 */
        getChatKey: (id = lifeId) => id ?? chatKey(),
        getChatState: (chatId = host.getChatId()) => lifeId == null ? chatTarget(chatId).get() : scoped().getChatState(),
        mutateChat: (fn, chatId = host.getChatId()) => lifeId == null ? chatTarget(chatId).mutate(fn) : scoped().mutateChat(fn),
        getPending: (key) => (key === 'settings' ? settings : chatTarget(key)).getPending(),
        retryPending: key => (key === 'settings' ? settings : chatTarget(key)).retryPending(),
        discardPending: key => (key === 'settings' ? settings : chatTarget(key)).discardPending(),
        async flush() { await Promise.all([settings.flush(), ...[...targets.values()].map(t => t.flush)].map(x => (typeof x === 'function' ? x() : x))); },
        invalidate() { settings.invalidate(); for (const t of targets.values()) t.invalidate(); },
        close() { closed = true; },
    };
}

function mergeInto(target, patch) {
    for (const [k, v] of Object.entries(patch)) {
        if (v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object') mergeInto(target[k], v);
        else target[k] = structuredClone(v);
    }
}
