import { shownName } from '../../../src/apps/kit.js';
import { btn, esc, icon } from '../parts.js';
import { showError, wire } from './shared.js';
import { openWorkshop } from './prompt-workshop.js';

const title = (label, name) => `<header class="lv-journal-head"><div><small>${esc(name)}</small><h2>${label}</h2></div>${icon('edit', 23)}</header>`;
const footer = (back, save) => `<div class="lv-sheetactions">${btn('journal-back', back)}${btn('save', save, 'lv-primary')}</div>`;
const check = (text, checked) => `<label class="lv-journal-check"><input type="checkbox" ${checked ? 'checked' : ''}>${text}</label>`;
const options = (values, selected) => values.map(c => `<option ${selected === c ? 'selected' : ''}>${esc(c)}</option>`).join('');

const tabs = { book: '小本本', relation: '目前的关系', known: 'TA 知道的我' };
export const notebookEntry = () => `<div class="lv-journal-tabs">${Object.entries(tabs).map(([id, name]) =>
    btn('journal:' + id, id === 'book' ? 'TA 的小本本' : name, 'lv-paperbtn')).join('')}</div>`;

export function openNotebook(ctx, id, tab, back) {
    const { data, ui } = ctx;
    const c = data.getContact(id), name = shownName(c);
    const saveId = data.getNotebook(id).saveId;
    let category = '';
    function page(label, body, handlers) {
        ui.sheet(title(label, `${name}　/　本档手札`) + body, {
            ariaLabel: label, wire: s => wire(s, { 'journal-back': back, ...handlers(s) }),
        });
    }
    async function apply(action, input, next = paint) {
        try { await data.editNotebook(id, saveId, action, input); next(); }
        catch (e) { showError(ctx, e); }
    }
    function paint() {
        const book = data.getNotebook(id);
        if (book.saveId !== saveId) { ui.closeSheet(); ui.toast('存档已切换，请重新打开'); return; }
        if (tab !== 'book') {
            const card = book[tab], relation = tab === 'relation';
            const history = [...(card.history ?? [])].reverse();
            const extra = relation ? `<h3>关系变化</h3>${history.map(h => `<div class="lv-journal-paper"><small>${esc(new Date(h.at).toLocaleDateString('zh-CN'))}　${esc(h.reason)}</small><p>此前 · ${esc(h.text)}</p></div>`).join('') || '<p class="lv-note">还没有变化记录。</p>'}`
                : `<div class="lv-journal-paper"><b>从小本本里记住的</b><p>${esc(book.highlights || '置顶或多次提到的事会汇集在这里。')}</p></div>`;
            page(tabs[tab], `<p class="lv-note">${relation ? '你们的关系真的变了，TA 才会改这一页。' : '只写 TA 亲历或你亲口告诉 TA 的事。锁定后，下方摘录也会固定。'}</p>`
                + `<label class="lv-field">${relation ? '现在的我们' : '初识印象与补充'}<textarea rows="5" class="lv-textarea" placeholder="写下一两句话…">${esc(card.text || '')}</textarea></label>`
                + check('锁定自动更新，仍可手动编辑', card.locked) + extra + footer('返回档案', '保存卡片'), s => ({
                save: () => apply(tab, { text: s.querySelector('textarea').value, locked: s.querySelector('input').checked }, back),
            }));
            return;
        }
        const whole = data.getSettings().notebook.mode === 'all';
        const recalled = book.recalled.map(key => book.notes.find(n => n.id === key)).filter(Boolean);
        const filters = ['', ...book.categories.filter(cat => book.notes.some(n => n.category === cat))];
        if (!filters.includes(category)) category = '';
        const notes = book.notes.filter(n => !category || n.category === category).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.at - a.at);
        const find = key => notes.find(n => n.id === key);
        const row = n => `<article class="lv-journal-paper"><small>${esc(n.category)}　·　重要度 ${n.weight ?? 1}${n.pinned ? '　·　置顶' : ''}</small><p>${esc(n.text)}</p>`
            + `<div class="lv-journal-tools">${btn('pin:' + n.id, n.pinned ? '取消置顶' : '置顶')}${btn('edit:' + n.id, '编辑')}${btn('remove:' + n.id, '删除')}</div></article>`;
        page('TA 的小本本', `<div class="lv-journal-tools">${btn('auto', book.auto ? '自动记事 · 开' : '自动记事 · 关', 'lv-paperbtn')}${btn('diagnostic', data.getSettings().developerMode === true && !whole ? '检索诊断' : '怎么带、作废记录', 'lv-paperbtn')}${btn('add', '＋ 添加', 'lv-primary')}</div>`
            + (whole ? `<p class="lv-note">每次回信整本都带上${book.notes.length ? `，现在 ${book.notes.length} 条` : ''}。</p>` : `<div class="lv-journal-recall"><b>这一轮想起了</b>${recalled.map(n => `<p>${esc(n.text)}</p>`).join('') || '<p>还没有相关记忆</p>'}</div>`)
            + `<div class="lv-journal-tabs">${filters.map(cat => btn('filter:' + cat, esc(cat || '全部'), cat === category ? 'lv-choice lv-selected' : 'lv-choice')).join('')}</div>`
            + (notes.map(row).join('') || `<p class="lv-note">${book.auto ? '这里还空着。聊到以后用得着的事，TA 会自己记下，你也可以先写一条。' : '这里还空着。自动记事关着，可以打开，或手动写下第一条。'}</p>`)
            + `<div class="lv-sheetactions">${btn('journal-back', '返回档案')}</div>`, () => ({
            diagnostic: () => diagnostic(book),
            filter: value => { category = value; paint(); },
            auto: () => apply('auto', { enabled: !book.auto }),
            pin: key => apply('pin', { id: key }),
            remove: key => page('删除这条记忆？', `<p>${esc(find(key).text)}</p><p class="lv-note">作废后不再带给 TA，可在「作废记录」里恢复。</p>${footer('取消', '确认删除')}`,
                () => ({ 'journal-back': paint, save: () => apply('delete', { id: key }) })),
            edit: key => edit(book, find(key)), add: () => edit(book),
        }));
    }
    function diagnostic(book) {
        const developer = data.getSettings().developerMode === true;
        const trace = developer ? book.trace : null;
        const attempts = trace?.attempts?.map(key => layer[key]).join(' → ');
        const fmt = score => Number(score).toFixed(2);
        const rows = (trace?.hits ?? []).map(hit => {
            const note = book.notes.find(n => n.id === hit.id);
            if (!note) return '';
            return `<div class="lv-journal-paper"><b>${fmt(hit.score)}　${esc(note.category)}</b><p>${esc(note.text)}</p>`
                + `<small>相关 ${fmt(hit.relevance)}　重要 ${fmt(hit.importance)}　时近 ${fmt(hit.recency)}</small></div>`;
        }).join('');
        const whole = data.getSettings().notebook.mode === 'all';
        const detail = trace && !whole && trace.layer !== 'all' ? `<b>${esc(attempts)}</b><p class="lv-note">${trace.layer === 'transformers' ? '酒馆相关度按返回名次折算。' : trace.layer === 'endpoint' ? `模型 ${esc(trace.model)}，相关度用余弦相似度。` : '按中文关键词、分类和 BM25 检索。'}分项乘以权重后相加，置顶优先，其余按分类选取。时近分每 30 天减半。</p>` : '';
        const retired = book.deleted.map(n => `<div class="lv-journal-paper"><small>${esc(n.category)}　·　已作废</small><p>${esc(n.text)}</p>${btn('restore:' + n.id, '恢复', 'lv-paperbtn')}</div>`).join('');
        page(whole || !developer ? '小本本怎么带' : '本轮检索', detail + (!developer ? '<p class="lv-note">可修改携带方式，找回已作废的记忆。</p>' : whole ? '<p class="lv-note">现在整本都带，不用检索。</p>' : rows || '<p class="lv-note">还没有召回记录。</p>')
            + btn('tune', whole ? '改带法和写法' : '检索设置与重建索引', 'lv-paperbtn')
            + (retired ? `<details><summary>作废记录 · ${book.deleted.length}</summary>${retired}</details>` : '')
            + `<div class="lv-sheetactions">${btn('journal-back', '返回小本本')}</div>`, () => ({
            'journal-back': paint, tune: () => openRetrieval(ctx, id, paint), restore: key => apply('restore', { id: key }),
        }));
    }
    function edit(book, note = {}) {
        page(note.id ? '编辑记忆' : '记一件小事',
            `<label class="lv-field">分类<select>${options(book.categories, note.category || category)}</select></label>`
            + '<label class="lv-field">自定义分类<input maxlength="20" placeholder="留空使用上面的分类"></label>'
            + `<label class="lv-field">重要度（1 至 5）<select name="weight">${options([1, 2, 3, 4, 5], note.weight || 1)}</select></label>`
            + `<label class="lv-field">一句话<textarea rows="4" maxlength="240" class="lv-textarea" placeholder="例如　咖啡：喜欢热拿铁">${esc(note.text ?? '')}</textarea></label>`
            + (note.history ?? []).map(h => `<p class="lv-note">旧版 · ${esc(h.text)}</p>`).join('') + footer('取消', '保存'), s => ({
            'journal-back': paint, save: () => {
                const cat = s.querySelector('input').value.trim() || s.querySelector('select').value;
                return apply('write', { id: note.id, category: cat, weight: Number(s.querySelector('[name="weight"]').value), text: s.querySelector('textarea').value }, () => { category = cat; paint(); });
            },
        }));
    }
    paint();
}

const layer = { all: '整本', transformers: '酒馆向量', endpoint: '本机兼容端点', local: '本地 BM25' };
export function openRetrieval(ctx, id, back = () => ctx.ui.closeSheet(), el = null) {
    const { data, ui } = ctx;
    const o = data.getSettings().notebook;
    const contacts = data.getContacts().filter(c => data.getPhoneState().threads[c.id]?.kind !== 'group');
    const field = (key, label) => `<label class="lv-field">${label}<input type="number" step="0.1" min="0" max="5" name="${key}" value="${o[key]}"></label>`;
    const modeNames = { all: '整本都带（推荐）', auto: data.capabilities?.localTools ? '只挑相关的 · 兼容端点 → 关键词' : '只挑相关的 · 酒馆 → 兼容端点 → 关键词', endpoint: '只挑相关的 · 本机兼容端点 → 关键词', local: '只挑相关的 · 仅关键词' };
    const books = contacts.map(c => ({ id: c.id, name: shownName(c), saveId: c.homeChat?.chatId }));
    ui.sheet(title('小本本怎么带', '设置　/　记忆')
        + `<label class="lv-field">回信时<select name="mode">${Object.entries(modeNames).map(([v, name]) => `<option value="${v}" ${o.mode === v ? 'selected' : ''}>${name}</option>`).join('')}</select></label>`
        + `<p class="lv-note">每条都记得很短，整本带也不多。写到八千字以上，才先舍掉不重要的旧事。</p>${el && data.getSettings().developerMode === true ? btn('note-style', '改 TA 记事的写法', 'lv-paperbtn') : ''}`
        + `<details class="lv-vision-adv" ${o.mode === 'all' ? '' : 'open'}><summary>高级：只挑相关的几条</summary>`
        + (data.capabilities?.localTools ? '' : `<div class="lv-journal-paper"><b>酒馆 · transformers</b><p>实际模型由酒馆配置，接口不返回名称。默认 jina-embeddings-v2-base-en 偏重英文。</p><p>中文建议用 multilingual-e5-small 或 bge-m3（含 Ollama）。换模型后请重建索引。</p></div>`)
        + `<label class="lv-field">本机 OpenAI 兼容端点<input name="url" type="url" placeholder="http://127.0.0.1:11434/v1/embeddings" value="${esc(o.url)}"></label>`
        + `<label class="lv-field">嵌入模型<input name="model" placeholder="bge-m3" value="${esc(o.model)}"></label>`
        + '<p class="lv-note">可留空。兼容端点会收到条目和近聊文本，向量随存档保存。</p>'
        + `<div class="lv-journal-factors">${field('relevance', '相关权重')}${field('importance', '重要权重')}${field('recency', '时近权重')}</div>`
        + (books.length ? `<label class="lv-field">要重建的当前存档<select name="book">${books.map((b, i) => `<option value="${i}" ${id === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>`
            + btn('rebuild', '保存并重建小本本索引', 'lv-paperbtn') : '') + '</details>' + footer('返回', '保存设置'), {
        ariaLabel: '小本本怎么带', wire(s) {
            s.querySelector('[name="mode"]').onchange = e => { s.querySelector('details').open = e.target.value !== 'all'; };
            const get = name => s.querySelector(`[name="${name}"]`).value.trim();
            async function save(rebuild) {
                if (!s.querySelectorAll('input:invalid').length) {
                    const notebook = { mode: get('mode'), model: get('model'), url: get('url'),
                        relevance: Number(get('relevance')), importance: Number(get('importance')), recency: Number(get('recency')) };
                    if (!['all', 'local'].includes(notebook.mode) && !!notebook.url !== !!notebook.model) return ui.toast('请同时填写端点与模型，或同时留空');
                    const book = rebuild && books[Number(get('book'))];
                    try {
                        await data.updateSettings({ notebook });
                        if (book) {
                            back();
                            const used = await data.rebuildNotebook(book.id, book.saveId);
                            ui.toast(`已重建 · ${layer[used]}`);
                        } else { back(); ui.toast('已保存'); }
                    } catch (e) { showError(ctx, e); }
                } else ui.toast('请核对端点地址与权重（0 至 5）');
            }
            wire(s, { 'journal-back': back, 'note-style': () => { ui.closeSheet(); openWorkshop(el, ctx, 'notebook_rules'); }, rebuild: () => save(true), save: () => save(false) });
        },
    });
}
