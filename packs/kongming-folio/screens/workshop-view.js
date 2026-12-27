import { SCENES, shownName } from '../../../src/apps/kit.js';
import { esc } from '../parts.js';

export const names = { user: '用户消息', system: '系统指令', text: '正文', assistant: '角色回复' };
export const button = (action, label, attrs = '') =>
    `<button type="button" data-do="${esc(action)}" ${attrs}>${esc(label)}</button>`;
export const chosen = yes => `aria-pressed="${!!yes}"`;
export const values = fields => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.current]));

const cleanName = t => t.name.replace('（最常改）', '');

/** 命中的那一小段正文，搜到的字标出来。 */
function snippet(t, needle) {
    for (const text of Object.values(values(t.fields))) {
        const at = text.toLowerCase().indexOf(needle);
        if (at < 0) continue;
        const start = Math.max(0, at - 12), line = text.slice(start, at + needle.length + 26).replace(/\s+/g, ' ');
        const hit = line.toLowerCase().indexOf(needle);
        const body = hit < 0 ? esc(line) : esc(line.slice(0, hit)) + '<mark>' + esc(line.slice(hit, hit + needle.length)) + '</mark>' + esc(line.slice(hit + needle.length));
        return (start ? '…' : '') + body + '…';
    }
    return esc(t.purpose);
}
const row = (t, id, needle = '') => `<button type="button" class="lv-w-row" data-do="edit:${esc(t.id)}" ${chosen(t.id === id)}>
    <b>${esc(cleanName(t))}${t.stale ? '<i>默认有更新</i>' : t.overridden ? '<i>已改</i>' : ''}</b><small>${needle ? snippet(t, needle) : esc(t.purpose)}</small></button>`;

/** 分册：常用、已改、全部，再按模块。 */
export function shelves(modules) {
    const all = modules.flatMap(m => m.templates), changed = list => list.filter(t => t.overridden).length;
    return [
        { id: 'often', title: '常用', items: all.filter(t => t.name.includes('最常改')) },
        { id: 'changed', title: '已改', items: all.filter(t => t.overridden) },
        { id: 'all', title: '全部', items: all },
        ...modules.map(m => ({ id: m.id, title: m.title, items: m.templates, book: true })),
    ].map(shelf => ({ ...shelf, changed: changed(shelf.items) }));
}

export function library(modules, query, id, shelfId = 'often') {
    const list = shelves(modules), needle = query.trim().toLowerCase();
    if (needle) {
        const hits = list.find(s => s.id === 'all').items.filter(t => [t.name, ...Object.values(values(t.fields))].some(v => v.toLowerCase().includes(needle)));
        return `<h3>找到 ${hits.length} 条</h3>` + (hits.map(t => row(t, id, needle)).join('') || '<p>换个名字或正文里的词试试。</p>');
    }
    const shelf = list.find(s => s.id === shelfId) ?? list[0];
    return `<h3>${esc(shelf.title)}<small>${shelf.items.length} 条</small></h3>`
        + (shelf.items.map(t => row(t, id)).join('') || '<p>还没有改过的。改完保存后会列在这里。</p>')
        + (shelf.book && shelf.changed ? button('resetBook:' + shelf.id, '恢复本册默认', 'class="lv-w-quiet"') : '');
}

export function setsView(sets) {
    return `<div class="lv-w-sheet"><h2>方案</h2><p>把现在的整套写法存成一个方案，想换的时候再换回来。</p>
        <div class="lv-w-saveas"><input data-set-name maxlength="100" aria-label="方案名字" placeholder="给方案起个名字">${button('setSave', '存下现在这套', 'class="lv-w-primary"')}</div>
        ${sets.map(({ id, name }) => `<div class="lv-w-set"><b>${esc(name)}</b><div class="lv-w-bar">${button('setApply:' + id, '换上', 'class="lv-w-strong"')}${button('setRename:' + id, '改名')}${button('setExport:' + id, '导出')}${button('setRemove:' + id, '删除', 'class="lv-w-danger"')}</div></div>`).join('')
            || '<p class="lv-w-none">还没有方案。</p>'}</div>`;
}

// 限制极多短行时的内存占用，普通段落按最长公共子序列对齐。
export function compareLines(before, after) {
    const a = before.split('\n'), b = after.split('\n');
    const matrix = a.length * b.length <= 1000000 && Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
    if (matrix) for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) matrix[i][j] = a[i] === b[j]
            ? matrix[i+1][j+1] + 1 : Math.max(matrix[i+1][j], matrix[i][j+1]);
    }
    const lines = [];
    const line = (sign, text) => lines.push(`<div data-sign="${sign}"><span>${sign}</span>${esc(text)}</div>`);
    let i = 0, j = 0;
    while (i < a.length || j < b.length) {
        if (a[i] === b[j]) { line(' ', a[i++]); j++; }
        else if (j === b.length || i < a.length && (matrix ? matrix[i+1][j] >= matrix[i][j+1] : i <= j)) line('−', a[i++]);
        else line('＋', b[j++]);
    }
    return '<div class="lv-diff">' + lines.join('') + '</div>';
}

/** 在窗口里展开、能滚动的单选列表。原生下拉在小窗里会伸到窗外，看不全。 */
export function picker(key, label, rows, current) {
    const now = rows.find(([id]) => id === current)?.[1] ?? '请选择';
    return `<details class="lv-w-pick" data-pick="${key}"><summary>${esc(label)}<b>${esc(now)}</b></summary><div role="group" aria-label="${esc(label)}">${rows.map(([id, name]) =>
        button(`${key}:${id}`, name, chosen(id === current))).join('')}</div></details>`;
}

export function requestView({ messages, highlights, sample }, contacts, contactId) {
    const count = messages.reduce((sum, m) => sum + Array.from(m.content).length, 0);
    return `${picker('contact', '联系人', contacts.length ? contacts.map(c => [c.id, shownName(c)]) : [['', '示例联系人']], contactId ?? '')}
        <h3>整份请求 · ${count} 字</h3>
        <p>${sample ? '使用示例资料' : '用联系人资料和示例情境拼接'}，部分任务使用示例内容。高亮处是这一条，尚未发送。</p>`
        + messages.map(({ role, content }, i) => {
            const marks = highlights.filter(h => h.message === i);
            let start = 0, html = '';
            for (const mark of marks) {
                html += esc(content.slice(start, mark.start)) + '<mark>' + esc(content.slice(mark.start, mark.end)) + '</mark>';
                start = mark.end;
            }
            return `<details ${marks.length ? 'open' : ''}><summary>${names[role] ?? '资料'} · ${esc(content.trim().slice(0, 12))}…<small>${marks.length ? '含本条' : Array.from(content).length + ' 字'}</small></summary><div class="lv-copy">${html + esc(content.slice(start))}</div></details>`;
        }).join('');
}

export function importPlan(api, raw, templates) {
    if (raw?.kind !== 'blueprint-live-prompts' || raw.version !== 1 || !raw.overrides || Array.isArray(raw.overrides)
        || typeof raw.overrides !== 'object') throw new Error('请选择从提示词后台导出的文件。');
    const current = api.exportBundle();
    for (const section of [raw.labels, raw.layouts]) {
        if (section !== undefined && (!section || typeof section !== 'object' || Array.isArray(section))) throw new Error('请检查小标题和词条顺序。');
    }
    for (const [kind, layout] of Object.entries(raw.layouts ?? {})) {
        if (!Object.hasOwn(SCENES, kind) || !Array.isArray(layout) || !layout.length) throw new Error('词条顺序有误。');
    }
    const labels = api.labels();
    const merge = raw.partial === true;
    const overrides = merge ? structuredClone(current.overrides) : {};
    for (const [id, fields] of Object.entries(raw.overrides)) {
        const t = templates.find(item => item.id === id);
        if (!t || !fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('有无法识别的提示词，请检查文件。');
        for (const [key, text] of Object.entries(fields)) {
            if (key === 'base') continue;
            if (!Object.hasOwn(t.fields, key) || typeof text !== 'string' || text.length > 12000 || !text.trim())
                throw new Error('请检查「' + t.name + '」的内容。');
        }
        overrides[id] = { ...overrides[id], ...fields };
    }
    for (const [key, text] of Object.entries(raw.labels ?? {})) {
        if (!Object.hasOwn(labels, key) || typeof text !== 'string' || text.length > 12000) throw new Error('小标题内容有误。');
    }
    const next = api.normalizeBundle({ overrides, labels: { ...(merge ? current.labels : {}), ...raw.labels },
        layouts: { ...current.layouts, ...raw.layouts } });
    const changes = templates.filter(t => Object.entries(t.fields).some(([k, v]) =>
        (next.overrides[t.id]?.[k] ?? v.default) !== v.current)).map(t => t.name);
    for (const [k, v] of Object.entries(labels)) if ((next.labels[k] ?? v.default) !== v.current) changes.push('小标题 · ' + v.default);
    for (const k of Object.keys(SCENES)) if (JSON.stringify(next.layouts[k]) !== JSON.stringify(current.layouts[k]))
        changes.push(SCENES[k] + '的词条顺序');
    return { changes, bundle: { ...next, kind: raw.kind, version: 1 } };
}
