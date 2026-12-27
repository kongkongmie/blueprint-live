// 整份存档和分块之间来回拆装，以及两台设备各改各的时怎么合。

const WHOLE = ['phone', 'brain', 'brainKnowledge', 'localCards', 'spareIdentities'];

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
export const same = (x, y) => x === y || JSON.stringify(x) === JSON.stringify(y);
const listed = v => Array.isArray(v) && v.every(item => plain(item) && typeof item.id === 'string');

/** 逐项三方合并。两边各加各的都留下；同一处两边都改了听线上的，文字和说不清的列表记一笔 clash。 */
function merge3(b, m, t, note, strict, path = '') {
    // 关系记录只随所属线程删除，旧客户端的缺字段不等于恢复好友。
    if (path.endsWith('.bond') && (m === undefined || t === undefined)) return m ?? t;
    if (same(m, b) || same(m, t)) return t;
    if (same(t, b)) return m;
    if (path === 'main.visionLines.item' || path === 'main.api.vision') { note(); return t; }
    if (m === undefined || t === undefined) { if (strict) note(); return t ?? m; } // 一边删了、一边还在改：留着
    if (plain(m) && plain(t)) {
        const out = {};
        for (const key of new Set([...Object.keys(t), ...Object.keys(m)])) {
            const next = merge3(plain(b) ? b[key] : undefined, m[key], t[key], note, strict, path + '.' + key);
            if (next !== undefined) out[key] = next;
        }
        if (path.endsWith('.bond')) {
            const direction = value => [value?.theirs, value?.until, value?.found];
            const [base, mine, remote] = [b, m, t].map(direction);
            const [theirs, until, found] = same(remote, base) ? mine : remote;
            Object.assign(out, { theirs, until, found });
        }
        return out;
    }
    if (listed(m) && listed(t)) {
        const [before, mine, theirs] = [listed(b) ? b : [], m, t].map(list => new Map(list.map(item => [item.id, item])));
        const out = [];
        for (const id of new Set([...theirs.keys(), ...mine.keys()])) {
            const next = merge3(before.get(id), mine.get(id), theirs.get(id), note, strict, path + '.item');
            if (next !== undefined) out.push(next);
        }
        return out.every(item => Number.isFinite(item.createdAt)) ? out.sort((x, y) => x.createdAt - y.createdAt) : out;
    }
    if (strict || typeof t === 'string' || Array.isArray(t)) note();
    return t;
}

/** 三方合并分块：base 是上次同步时的样子。返回 { parts, clash }，clash = 有内容让给了线上的分块。 */
function mergeMain(b, m, t, note, strict) {
    const merged = merge3(b, m, t, note, strict, 'main');
    const vision = value => [value?.api?.vision, value?.visionLineId];
    const queue = value => [value?.draw?.cloudQueue, value?.draw?.queueUrl];
    const choose = read => {
        const [before, local, remote] = [b, m, t].map(read);
        if (same(remote, before)) return local;
        if (!same(local, before) && !same(local, remote)) note();
        return remote;
    };
    const [config, id] = choose(vision);
    if (merged.api) merged.api.vision = config;
    if (id !== undefined) merged.visionLineId = merged.visionLines?.some(line => line.id === id) ? id : '';
    if (merged.draw) [merged.draw.cloudQueue, merged.draw.queueUrl] = choose(queue);
    return merged;
}

export function mergeSave(base, mine, theirs, { strict = false } = {}) {
    const parts = {}, clash = [];
    for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
        const [b, m, t] = [base[key], mine[key], theirs[key]];
        if (m === b || m === t) parts[key] = t;
        else if (t === b) parts[key] = m;
        else if (m === undefined || t === undefined) {
            if (strict) clash.push(key);
            parts[key] = t ?? m;
        }
        else {
            let hit = false;
            const merge = key === 'main' ? mergeMain : merge3;
            parts[key] = JSON.stringify(merge(b === undefined ? undefined : JSON.parse(b), JSON.parse(m), JSON.parse(t), () => { hit = true; }, strict));
            if (hit) clash.push(key);
        }
        if (parts[key] === undefined) delete parts[key];
    }
    return { parts, clash };
}
