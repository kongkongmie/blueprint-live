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
export const INDEX_FILE = 'bp-live-save.json';
const KIND = 'blueprint-live-save', FORMAT = 1, KEEP_PAST = 5, WAIT_MS = 800, SETTLE_MS = 2_000, TRASH_MS = 90_000, KEEP_LINE = 40, RETRY_MS = [5_000, 15_000, 60_000];
const WHOLE = ['phone', 'brain', 'brainKnowledge', 'localCards'];

const random = () => Math.random().toString(36).slice(2, 10);
const fail = (code, message, cause) => Object.assign(new Error(message, { cause }), { code });

/** 整份存档 → { 分块名: JSON }。人生按原来的先后排。 */
export function splitSave(value) {
    const { lives = {}, ...main } = value;
    const parts = {};
    for (const key of WHOLE) if (main[key] !== undefined) { parts[key] = JSON.stringify(main[key]); delete main[key]; }
    for (const [id, life] of Object.entries(lives)) parts['life:' + id] = JSON.stringify(life);
    return { main: JSON.stringify(main), ...parts };
}

export function joinSave(parts) {
    const value = { ...JSON.parse(parts.main), lives: {} };
    for (const [key, text] of Object.entries(parts)) {
        if (key.startsWith('life:')) value.lives[key.slice(5)] = JSON.parse(text);
        else if (key !== 'main') value[key] = JSON.parse(text);
    }
    return value;
}

const plain = v => v && typeof v === 'object' && !Array.isArray(v);
const same = (x, y) => x === y || JSON.stringify(x) === JSON.stringify(y);
const listed = v => Array.isArray(v) && v.every(item => plain(item) && typeof item.id === 'string');

/** 逐项三方合并。两边各加各的都留下；同一处两边都改了听线上的，文字和说不清的列表记一笔 clash。 */
function merge3(b, m, t, note) {
    if (same(m, b) || same(m, t)) return t;
    if (same(t, b)) return m;
    if (m === undefined || t === undefined) return t ?? m; // 一边删了、一边还在改：留着
    if (plain(m) && plain(t)) {
        const out = {};
        for (const key of new Set([...Object.keys(t), ...Object.keys(m)])) {
            const next = merge3(plain(b) ? b[key] : undefined, m[key], t[key], note);
            if (next !== undefined) out[key] = next;
        }
        return out;
    }
    if (listed(m) && listed(t)) {
        const [before, mine, theirs] = [listed(b) ? b : [], m, t].map(list => new Map(list.map(item => [item.id, item])));
        const out = [];
        for (const id of new Set([...theirs.keys(), ...mine.keys()])) {
            const next = merge3(before.get(id), mine.get(id), theirs.get(id), note);
            if (next !== undefined) out.push(next);
        }
        return out.every(item => Number.isFinite(item.createdAt)) ? out.sort((x, y) => x.createdAt - y.createdAt) : out;
    }
    if (typeof t === 'string' || Array.isArray(t)) note();
    return t;
}

/** 三方合并分块：base 是上次同步时的样子。返回 { parts, clash }，clash = 有内容让给了线上的分块。 */
export function mergeSave(base, mine, theirs) {
    const parts = {}, clash = [];
    for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
        const [b, m, t] = [base[key], mine[key], theirs[key]];
        if (m === b || m === t) parts[key] = t;
        else if (t === b) parts[key] = m;
        else if (m === undefined || t === undefined) parts[key] = t ?? m;
        else {
            let hit = false;
            parts[key] = JSON.stringify(merge3(b === undefined ? undefined : JSON.parse(b), JSON.parse(m), JSON.parse(t), () => { hit = true; }));
            if (hit) clash.push(key);
        }
        if (parts[key] === undefined) delete parts[key];
    }
    return { parts, clash };
}

export function createSaveFiles({ io, version = '', now = () => Date.now(), timers = globalThis, journal = null, onNotice = () => {}, logger = console }) {
    let value, index = null, base = {};
    let dirty = false, timer = null, running = null, failures = 0, closed = false, error = null, size = 0;
    let stray = []; // 写了一半没用上的分块，下次成功后清掉
    let steps = []; // 最近几步的样子，被别人盖掉时用来找共同的那一步
    let settle = null;
    let wiped = false;
    let lost = null; // 合并时让掉的那份，写进备份之前一直拿着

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
        const text = await io.get(INDEX_FILE);
        if (text == null) return null;
        let doc;
        try { doc = JSON.parse(text); } catch (cause) { throw fail('SAVE_BROKEN', '存档索引读不出来', cause); }
        if (doc?.kind !== KIND || !doc.parts?.main) throw fail('SAVE_BROKEN', '存档索引读不出来');
        if (doc.version > FORMAT) throw fail('SAVE_NEWER', '这份存档是更新的蓝图 Live 写的，请先更新扩展');
        return doc;
    }
    async function readParts(files, known = {}) {
        const rows = await Promise.all(Object.entries(files).map(async ([key, file]) => {
            if (index?.parts[key] === file && known[key] !== undefined) return [key, known[key]];
            const text = await io.get(file);
            if (text == null) throw fail('SAVE_BROKEN', '存档少了一块：' + key);
            try { JSON.parse(text); } catch (cause) { throw fail('SAVE_BROKEN', '存档有一块读不出来：' + key, cause); }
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
        const doc = { kind: KIND, version: FORMAT, id: from?.id ?? random() + random(), stamp, line: [stamp, ...(from?.line ?? [])].slice(0, KEEP_LINE), at, app: version, parts: ordered, past, trash };
        await io.put(INDEX_FILE, JSON.stringify(doc));
        stray = [];
        journal?.writing([]);
        adopt(doc, parts);
        for (const file of drop) io.remove(file).catch(() => stray.push(file));
        if (settle == null && !closed) settle = timers.setTimeout(() => { settle = null; void api.refresh().catch(() => {}); }, SETTLE_MS);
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
        const known = new Set(remote.line ?? []), common = known.has(index?.stamp) ? base : steps.find(step => known.has(step.stamp))?.parts ?? {};
        const { parts, clash } = mergeSave(common, mine, theirs);
        if (clash.length) lost ??= mine;
        // 我刚写的那版被别人盖掉了：线上索引不认识那几块，记下来随下次保存清掉
        if (index && !known.has(index.stamp)) stray.push(...Object.values(index.parts));
        value = joinSave(parts);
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
                const still = from && !lost && Object.keys(parts).join('|') === Object.keys(base).join('|') && Object.keys(parts).every(key => parts[key] === base[key]);
                if (!still) await commit(parts, past, from);
                lost = null;
            } catch (cause) { dirty = true; throw cause; }
        }
    }

    function schedule(ms = WAIT_MS) {
        if (timer != null || closed || wiped) return;
        timer = timers.setTimeout(() => { timer = null; void flush().catch(() => {}); }, ms);
    }
    function flush() {
        if (timer != null) { timers.clearTimeout(timer); timer = null; }
        if (running) return running;
        if (!dirty || wiped) return Promise.resolve();
        running = (async () => {
            try {
                await save();
                journal?.clear();
                if (error) onNotice({ type: 'recovered' });
                error = null; failures = 0;
            } catch (cause) {
                logger.warn?.('[蓝图Live] 存档没写进去，稍后重试', cause);
                if (!error) onNotice({ type: 'failed', error: cause });
                error = cause;
                schedule(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
                throw cause;
            } finally { running = null; if (dirty && !error) schedule(); }
        })();
        return running;
    }

    const api = {
        current: () => value,
        set(next) { if (wiped) return; value = next; dirty = true; schedule(); },
        flush,
        /** 读存档。一份都没有就是新用户。 */
        async open() {
            let doc = await readIndex();
            if (!doc) return { fresh: true };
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
                for (const item of doc.past ?? []) {
                    try { adopt(doc, await readParts(item.parts)); used = item; break; } catch { /* 再往前找 */ }
                }
                if (!used) throw cause;
                index = { ...doc, parts: used.parts };
                dirty = true;
                logger.warn?.('[蓝图Live] 最新存档坏了，已用自动备份', cause);
            }
            value = joinSave(base);
            const left = journal?.read();
            // 上次关页面时没来得及写的。戳对不上，说明那次其实写进去了，或者别处已经往前走了。
            if (left && !used && left.id === doc.id && left.base === doc.stamp) {
                const mine = { ...base, ...left.parts };
                for (const key of left.gone ?? []) delete mine[key];
                value = joinSave(mine);
                dirty = true;
            }
            journal?.clear();
            if (dirty) schedule();
            return { restored: used ? used.at : null };
        },
        /** 回到前台时看一眼别的设备有没有写过，写过就取回来。 */
        async refresh() {
            if (!index || running || wiped) return;
            if (!dirty && (await readIndex())?.stamp === index.stamp) return;
            dirty = true;
            await flush();
        },
        /** 页面要关了：来不及走网络的，先在浏览器里留一份。 */
        keepUnsaved() {
            if (wiped || (!dirty && !running)) return;
            if (!index || !journal) return;
            const mine = splitSave(value);
            const parts = Object.fromEntries(Object.entries(mine).filter(([key, text]) => text !== base[key]));
            const gone = Object.keys(base).filter(key => !(key in mine));
            if (Object.keys(parts).length || gone.length) journal.write({ id: index.id, base: index.stamp, parts, gone });
        },
        status: () => ({ at: index?.at ?? 0, size, saving: dirty || !!running, error: error ? String(error.message || error) : '',
            past: (index?.past ?? []).map((item, i) => ({ id: i + ':' + item.at, at: item.at, app: item.app ?? '', clash: !!item.clash })) }),
        /** 换回某一份自动备份；换之前的这份也留进备份里。 */
        async restore(id) {
            await flush();
            const item = index?.past.find((entry, i) => i + ':' + entry.at === id);
            if (!item) throw fail('SAVE_MISSING', '这份备份已经不在了');
            running = (async () => {
                const from = index, parts = await readParts(item.parts);
                if ((await readIndex())?.stamp !== from.stamp) throw fail('SAVE_MOVED', '存档刚在别处更新过，请重新打开这一页');
                await commit(parts, [{ at: from.at, app: from.app, parts: from.parts }, ...from.past].slice(0, KEEP_PAST), from);
                value = joinSave(parts);
                dirty = false;
            })();
            try { await running; } finally { running = null; }
            onNotice({ type: 'restored' });
        },
        /** 清空：先撤索引（从这一刻起就是新用户），再删分块、自动备份和存档里提到的图片与旧聊天。之后这一页不再写，要刷新。 */
        async wipe() {
            const unsaved = dirty;
            wiped = true; // 先封住写入，再等手上这次写完；反过来会在空当里又写出一块没人认领的
            if (running) await running.catch(() => {});
            if (timer != null) timers.clearTimeout(timer);
            if (settle != null) timers.clearTimeout(settle);
            timer = settle = null;
            const giveUp = cause => { wiped = false; if (unsaved || dirty) { dirty = true; schedule(); } throw cause; };
            const doc = await readIndex().catch(giveUp) ?? index;
            const names = new Set([...stray, ...Object.keys(doc?.trash ?? {}), ...[doc?.parts ?? {}, ...(doc?.past ?? []).map(item => item.parts)].flatMap(Object.values)]);
            const texts = [...Object.values(base), ...await Promise.all([...names].map(name => io.get(name).catch(() => '')))];
            for (const text of texts) for (const [, name] of String(text ?? '').matchAll(/\/user\/files\/(bp-live-[\w.-]+\.(?:json|png|jpg|webp|gif))/g)) names.add(name);
            if (doc) await io.remove(INDEX_FILE).catch(giveUp);
            dirty = false;
            journal?.clear(); journal?.writing([]);
            index = null; base = {}; steps = []; value = undefined;
            const results = await Promise.allSettled([...names].map(name => io.remove(name)));
            return { files: names.size, left: results.filter(item => item.status === 'rejected').length };
        },
        async close() { closed = true; if (settle != null) timers.clearTimeout(settle); settle = null; try { await flush(); } finally { if (timer != null) timers.clearTimeout(timer); timer = null; } },
    };
    return api;
}
