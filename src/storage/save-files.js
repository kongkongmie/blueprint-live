// 酒馆版存档：写进用户文件目录（user/files），不进 settings.json。
// 一份索引（bp-live-save.json）指着若干分块文件：设置、剧情手机、主脑、卡库、每段人生各一块。
// - 每次只写改过的分块，用新文件名写完再写索引；中途断掉，旧索引指着的旧分块还在。
// - 索引带戳（stamp）。写之前先对一次：别的设备写过，就取回来逐项并在一起；同一处两边都改过，听线上的，
//   这边的那份整套留进「自动备份」，不悄悄丢。
// - 两台设备在同一瞬间写，后写的索引会盖掉先写的。索引里的 line 记着来历：线上那份不是从我这份长出来的，就退回共同的那一步
//   重新合并；写完过一会儿还会再看一眼。换下来的分块先进 trash，过一阵才删，免得别的设备正指着它。
// - 每天第一次保存前、换版本后第一次保存前，把旧索引记进 past。
// - 读不出来（断网、登录过期）就抛错，绝不拿空白存档顶上去。
// io：get(name) → 文本或 null（确认不存在）；put(name, 文本)；remove(name)。
import { createSaveOwner } from './save-owner.js';
import { recoverBackup, recoverJournal } from './save-recovery.js';
import { validSavePart } from './schema.js';
import { joinSave, mergeSave, same, splitSave } from './save-merge.js';
export { joinSave, mergeSave, splitSave };
import { archiveTrash, reclaimArchives } from './save-reclaim.js';

export const INDEX_FILE = 'bp-live-save.json';
const KIND = 'blueprint-live-save', FORMAT = 1, KEEP_PAST = 5, WAIT_MS = 800, SETTLE_MS = 2_000, TRASH_MS = 90_000, KEEP_LINE = 40, RETRY_MS = [5_000, 15_000, 60_000];

const random = () => Math.random().toString(36).slice(2, 10);
const fail = (code, message, cause) => Object.assign(new Error(message, { cause }), { code });

export function createSaveFiles({ io, version = '', now = () => Date.now(), timers = globalThis, journal = null, onNotice = () => {}, logger = console }) {
    let value, index = null, base = {};
    let dirty = false, timer = null, running = null, failures = 0, closed = false, error = null, size = 0;
    let stray = []; // 写了一半没用上的分块，下次成功后清掉
    let steps = []; // 最近几步的样子，被别人盖掉时用来找共同的那一步
    let settle = null;
    let wiped = false;
    let quiet = false; // 总开关关着：只写用户主动改的，不定时重试、不复看别的设备
    let repair = false;
    let firstWrite = null;
    let restoring = false, deferred = null;
    function assertWritable() {
        if (restoring) throw fail('SAVE_RESTORING', '正在换回备份，请等恢复完成后再试。');
    }
    let recoveredJournal = null;
    const removed = new Set();
    const archiveRefs = new Map();
    const locked = task => io.lock ? io.lock(task) : task();
    let lost = null; // 合并时让掉的那份，写进备份之前一直拿着
    const owner = createSaveOwner(cause => {
        if (timer != null) timers.clearTimeout(timer);
        if (settle != null) timers.clearTimeout(settle);
        timer = settle = null;
        error = cause;
        onNotice({ type: 'frozen', error: cause });
    });

    const day = at => new Date(at).toDateString();
    const fileOf = key => `bp-live-save-${key.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 60)}-${now().toString(36)}${random()}.json`;

    /** 要写一块新文件：先登记，半路断了（连同刷新页面）以后也认得出来，随下次保存清掉。 */
    function claim(key) {
        const file = fileOf(key);
        stray.push(file);
        journal?.writing(stray);
        return file;
    }

    async function readIndex() {
        try { await io.checkOwner?.({ fresh: true }); } catch (cause) {
            if (cause.code === 'SAVE_OWNER') owner.freeze();
            throw cause;
        }
        const text = await io.get(INDEX_FILE);
        if (text == null) return owner.check(null);
        let doc;
        try { doc = JSON.parse(text); } catch (cause) { throw fail('SAVE_BROKEN', '存档索引读不出来', cause); }
        if (doc?.kind !== KIND || !doc.parts?.main) throw fail('SAVE_BROKEN', '存档索引读不出来');
        if (doc.version > FORMAT) throw fail('SAVE_NEWER', '这份存档是更新的蓝图 Live 写的，请先更新扩展');
        if (firstWrite && doc.id === firstWrite.id && doc.stamp === firstWrite.stamp) {
            owner.bind(doc);
            adopt(doc, firstWrite.parts);
            firstWrite = null;
        }
        return owner.check(doc);
    }
    async function readParts(files, known = {}) {
        const rows = await Promise.all(Object.entries(files).map(async ([key, file]) => {
            if (index?.parts[key] === file && known[key] !== undefined) return [key, known[key]];
            const text = await io.get(file);
            if (text == null) throw fail('SAVE_BROKEN', '存档少了一块：' + key);
            try {
                if (!validSavePart(JSON.parse(text), key)) throw new Error('分块类型错误');
            } catch (cause) { throw fail('SAVE_BROKEN', '存档有一块读不出来：' + key, cause); }
            return [key, text];
        }));
        return Object.fromEntries(rows);
    }
    const weigh = parts => { size = Object.values(parts).reduce((n, text) => n + text.length, 0); };
    function adopt(doc, parts) {
        index = doc; base = parts; weigh(parts);
        steps = [{ stamp: doc.stamp, parts }, ...steps].slice(0, 8);
    }

    /** 写分块和索引。past 由调用方决定要不要添。 */
    async function commit(parts, past, from) {
        const files = {};
        await Promise.all(Object.entries(parts).map(async ([key, text]) => {
            if (from && base[key] === text && index?.parts[key]) { files[key] = index.parts[key]; return; }
            const file = claim(key);
            await io.put(file, text);
            files[key] = file;
        }));
        const ordered = Object.fromEntries(Object.keys(parts).map(key => [key, files[key]]));
        const stamp = random() + random(), at = now();
        const used = new Set([ordered, ...past.map(item => item.parts)].flatMap(Object.values));
        const old = [from?.parts ?? {}, ...(from?.past ?? []).map(item => item.parts)].flatMap(Object.values);
        const waiting = { ...Object.fromEntries([...old, ...stray].map(file => [file, at])), ...from?.trash };
        const trash = {}, drop = [];
        for (const [file, since] of Object.entries(waiting)) if (!used.has(file)) { if (at - since > TRASH_MS) drop.push(file); else trash[file] = since; }
        const doc = { kind: KIND, version: FORMAT, id: from?.id ?? random() + random(), stamp, line: [stamp, ...(from?.line ?? [])].slice(0, KEEP_LINE), at, app: version, parts: ordered, past, trash,
            archiveTrash: archiveTrash(from?.archiveTrash, base, parts, at, removed) };
        if ((await readIndex())?.stamp !== from?.stamp) throw fail('SAVE_MOVED', '存档刚在别处更新过，稍后重试');
        if (!from) firstWrite = { id: doc.id, stamp, parts };
        await io.put(INDEX_FILE, JSON.stringify(doc));
        firstWrite = null;
        owner.bind(doc);
        if (repair) {
            const readback = await readIndex();
            if (readback?.stamp !== stamp) throw fail('SAVE_MOVED', '存档修复尚未确认，请稍后重试');
            const written = Object.fromEntries(Object.entries(readback.parts).filter(([key, file]) => file !== from?.parts[key]));
            const checked = await readParts(written);
            if (Object.entries(checked).some(([key, text]) => text !== parts[key])) throw fail('SAVE_BROKEN', '新写入的存档块回读不一致');
            repair = false;
        }
        stray = [];
        journal?.writing([]);
        adopt(doc, parts);
        for (const file of drop) io.remove(file).catch(() => stray.push(file));
        try {
            await reclaimArchives({ doc, parts, readParts, readIndex, current: () => splitSave(value), io, delay: TRASH_MS, removed, cache: archiveRefs });
        } catch (cause) { logger.warn?.('[蓝图Live] 归档待下次回收', cause); }
        if (settle == null && !closed && !quiet) settle = timers.setTimeout(() => { settle = null; void api.refresh().catch(() => {}); }, SETTLE_MS);
    }
    function pastOf(from) {
        const past = [...(from?.past ?? [])];
        if (from && (day(from.at) !== day(now()) || from.app !== version)) past.unshift({ at: from.at, app: from.app, parts: from.parts });
        return past.slice(0, KEEP_PAST);
    }

    /** 线上比这边新：取回来，和这边没存的合在一起。 */
    async function pull(remote) {
        const theirs = await readParts(remote.parts, base);
        const mine = splitSave(value);
        const known = new Set([remote.stamp, ...(remote.line ?? [])]);
        const common = known.has(index?.stamp) ? base : steps.find(step => known.has(step.stamp))?.parts;
        if (!common) {
            if (!same(mine, base)) lost ??= mine;
            const keepOff = recoveredJournal && value?.enabled === false;
            value = joinSave(theirs);
            if (keepOff) value.enabled = false;
            adopt(remote, theirs);
            onNotice({ type: lost ? 'clash' : 'merged' });
            return;
        }
        const { parts, clash } = mergeSave(common, mine, theirs);
        if (clash.length) lost ??= mine;
        // 我刚写的那版被别人盖掉了：线上索引不认识那几块，记下来随下次保存清掉
        if (index && !known.has(index.stamp)) stray.push(...Object.values(index.parts));
        const keepOff = recoveredJournal && value?.enabled === false;
        value = joinSave(parts);
        if (keepOff) value.enabled = false;
        adopt(remote, theirs);
        onNotice({ type: clash.length ? 'clash' : 'merged' });
    }

    async function save() {
        while (dirty) {
            const remote = await readIndex();
            if (index && !remote) throw fail('SAVE_GONE', '存档文件不见了，这边的内容还在，正在重试');
            if (remote && remote.stamp !== index?.stamp) await pull(remote);
            dirty = false;
            const from = index, past = pastOf(from), parts = splitSave(value);
            try {
                if (lost) {
                    // 这边被让掉的那份整套存进备份
                    const files = {};
                    for (const [key, text] of Object.entries(lost)) {
                        if (base[key] === text) { files[key] = from.parts[key]; continue; }
                        files[key] = claim(key);
                        await io.put(files[key], text);
                    }
                    past.unshift({ at: now(), app: version, clash: true, parts: files });
                    past.length = Math.min(past.length, KEEP_PAST);
                }
                const still = from && !lost && !repair && same(parts, base);
                if (!still) await commit(parts, past, from);
                lost = null;
            } catch (cause) { dirty = true; throw cause; }
        }
    }

    function schedule(ms = WAIT_MS) {
        if (timer != null || closed || wiped || owner.frozen) return;
        timer = timers.setTimeout(() => { timer = null; void flush().catch(() => {}); }, ms);
    }
    function flush() {
        if (timer != null) { timers.clearTimeout(timer); timer = null; }
        if (running) return running;
        if (owner.frozen) return Promise.reject(error);
        if (!dirty || wiped) return Promise.resolve();
        running = (async () => {
            try {
                await locked(save);
                if (recoveredJournal && same(journal?.read(), recoveredJournal)) journal.clear();
                recoveredJournal = null;
                if (error) onNotice({ type: 'recovered' });
                error = null; failures = 0;
            } catch (cause) {
                if (cause.code === 'SAVE_OWNER' && !owner.frozen) owner.freeze();
                if (owner.frozen) throw cause;
                logger.warn?.('[蓝图Live] 存档没写进去，稍后重试', cause);
                if (!error && !quiet) onNotice({ type: 'failed', error: cause });
                error = cause;
                if (quiet) hold();
                else schedule(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
                throw cause;
            } finally { running = null; if (dirty && !error) schedule(); }
        })();
        return running;
    }

    /** 关着时没写进去：离页暂存里留一份，并让用户知道。 */
    function hold() {
        api.keepUnsaved();
        onNotice({ type: 'held', error });
    }

    const api = {
        current: () => value,
        assertWritable,
        set(next) {
            if (wiped || owner.frozen) return;
            if (restoring) {
                deferred ??= { base: splitSave(value ?? {}), mine: null };
                deferred.mine = splitSave(next);
                return;
            }
            value = next; dirty = true; schedule();
        },
        flush,
        /** 读存档。一份都没有就是新用户。 */
        async open() {
            let doc = await readIndex();
            owner.bind(doc);
            const left = journal?.read();
            if (!doc) {
                const mine = recoverJournal(left, null, {});
                if (!mine) return { fresh: true };
                value = joinSave(mine.parts);
                recoveredJournal = left;
                dirty = repair = true;
                schedule();
                return { restored: null };
            }
            let used = null;
            stray.push(...journal?.writing() ?? []); // 上次关页面时写到一半的
            try {
                try { adopt(doc, await readParts(doc.parts)); }
                catch (cause) {
                    // 正好撞上别的设备在保存：换成新索引再读一次
                    const next = cause.code === 'SAVE_BROKEN' ? await readIndex() : null;
                    if (!next || next.stamp === doc.stamp) throw cause;
                    doc = next;
                    adopt(doc, await readParts(doc.parts));
                }
            } catch (cause) {
                if (cause.code !== 'SAVE_BROKEN') throw cause;
                const backup = await recoverBackup(doc.past ?? [], readParts);
                if (!backup) throw cause;
                used = backup.item;
                const damaged = new Set(Object.values(doc.parts));
                stray = stray.filter(file => !damaged.has(file));
                adopt({ ...doc, parts: used.parts, past: backup.past }, backup.parts);
                dirty = repair = true;
                logger.warn?.('[蓝图Live] 最新存档坏了，已用自动备份', cause);
            }
            value = joinSave(base);
            const mine = recoverJournal(left, doc, base);
            if (mine) {
                value = joinSave(mine.parts);
                lost = mine.lost;
                if (lost) onNotice({ type: 'clash' });
                recoveredJournal = left;
                dirty = repair = true;
            }
            if (dirty) schedule();
            return { restored: used ? used.at : null, ...(lost ? { journalClash: true } : {}) };
        },
        /** 回到前台时看一眼别的设备有没有写过，写过就取回来。 */
        async refresh() {
            if (running || restoring || wiped || quiet || owner.frozen) return;
            if (!dirty && (await readIndex())?.stamp === index?.stamp) return;
            dirty = true;
            await flush();
        },
        /** 页面要关了：来不及走网络的，先在浏览器里留一份。 */
        keepUnsaved() {
            if (wiped || owner.frozen || (!dirty && !running)) return;
            if (!journal) return;
            const mine = splitSave(value);
            const parts = Object.fromEntries(Object.entries(mine).filter(([key, text]) => text !== base[key]));
            const gone = Object.keys(base).filter(key => !(key in mine));
            if (Object.keys(parts).length || gone.length || lost) {
                recoveredJournal = {
                    id: index?.id ?? null, base: index?.stamp ?? null, parts, gone,
                    before: Object.fromEntries([...Object.keys(parts), ...gone]
                        .filter(key => key in base).map(key => [key, base[key]])),
                    clash: lost,
                    first: firstWrite && { id: firstWrite.id, stamp: firstWrite.stamp },
                };
                journal.write(recoveredJournal);
                repair = true;
            }
        },
        /** 关机：停掉复看和重试，把手上没写的写一次。 */
        async suspend() {
            quiet = true;
            if (settle != null) timers.clearTimeout(settle);
            settle = null;
            const failed = !!error;
            try { await flush(); } catch { return; } // flush 里已经暂存并提示过
            if (failed && quiet && dirty) hold();
        },
        resume() {
            if (!quiet) return;
            quiet = false; failures = 0;
            if (dirty) schedule();
        },
        quiet: () => quiet,
        status: () => ({ at: index?.at ?? 0, size, frozen: owner.frozen, saving: !owner.frozen && (dirty || !!running), error: error ? (quiet ? '还有内容没存上，重新开启 Live 后接着存：' : '') + String(error.message || error) : '',
            past: (index?.past ?? []).map((item, i) => ({ id: i + ':' + item.at, at: item.at, app: item.app ?? '', clash: !!item.clash })) }),
        /** 换回某一份自动备份；换之前的这份也留进备份里。 */
        async restore(id) {
            assertWritable();
            restoring = true;
            try {
                await flush();
                await readIndex();
                const item = index?.past.find((entry, i) => i + ':' + entry.at === id);
                if (!item) throw fail('SAVE_MISSING', '这份备份已经不在了');
                running = locked(async () => {
                    const from = index, parts = await readParts(item.parts);
                    if ((await readIndex())?.stamp !== from.stamp) throw fail('SAVE_MOVED', '存档刚在别处更新过，请重新打开这一页');
                    await commit(parts, [{ at: from.at, app: from.app, parts: from.parts }, ...from.past].slice(0, KEEP_PAST), from);
                    value = joinSave(parts);
                });
                await running;
            } finally {
                running = null;
                restoring = false;
                if (deferred) {
                    const { parts, clash } = mergeSave(deferred.base, deferred.mine, splitSave(value ?? {}), { strict: true });
                    if (clash.length) lost ??= deferred.mine;
                    deferred = null;
                    value = joinSave(parts);
                    dirty = true;
                    schedule();
                    if (clash.length) onNotice({ type: 'clash' });
                }
            }
            onNotice({ type: 'restored' });
        },
        /** 清空：先撤索引（从这一刻起就是新用户），再删分块、自动备份和存档里提到的图片与旧聊天。之后这一页不再写，要刷新。 */
        async wipe() {
            assertWritable();
            const unsaved = dirty;
            wiped = true; // 先封住写入，再等手上这次写完；反过来会在空当里又写出一块没人认领的
            if (running) await running.catch(() => {});
            if (timer != null) timers.clearTimeout(timer);
            if (settle != null) timers.clearTimeout(settle);
            timer = settle = null;
            const giveUp = cause => { wiped = false; if (unsaved || dirty) { dirty = true; schedule(); } throw cause; };
            return locked(async () => {
            const doc = await readIndex().catch(giveUp) ?? index;
            const names = new Set([...stray, ...Object.keys(doc?.trash ?? {}), ...Object.keys(doc?.archiveTrash ?? {}), ...[doc?.parts ?? {}, ...(doc?.past ?? []).map(item => item.parts)].flatMap(Object.values)]);
            const texts = [...Object.values(base), ...await Promise.all([...names].map(name => io.get(name).catch(() => '')))];
            for (const text of texts) for (const [, name] of String(text ?? '').matchAll(/\/user\/files\/(bp-live-[\w.-]+\.(?:json|png|jpg|webp|gif))/g)) names.add(name);
            if ((await readIndex().catch(giveUp))?.stamp !== doc?.stamp) giveUp(fail('SAVE_MOVED', '存档刚在别处更新过，请重试'));
            if (doc) await io.remove(INDEX_FILE).catch(giveUp);
            dirty = false;
            journal?.clear(); journal?.writing([]);
            index = null; base = {}; steps = []; value = undefined;
            const results = await Promise.allSettled([...names].map(name => io.remove(name)));
            return { files: names.size, left: results.filter(item => item.status === 'rejected').length };
            });
        },
        async close() { closed = true; if (settle != null) timers.clearTimeout(settle); settle = null; try { await flush(); } finally { if (timer != null) timers.clearTimeout(timer); timer = null; } },
    };
    return api;
}
