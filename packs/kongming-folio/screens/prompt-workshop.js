// 提示词后台：左边分册，中间条目，右边编辑。电脑上铺开三栏，手机上一页一页来。
import { esc } from '../parts.js';
import { names, button as btn, chosen, values, library, shelves, picker, setsView, compareLines, requestView, importPlan } from './workshop-view.js';

const primary = 'class="lv-w-primary"';
const bar = html => `<div class="lv-w-bar">${html}</div>`;
const title = t => t.name.replace('（最常改）', '');

const TOOLS = [['sets', '方案'], ['labels', '小标题表'], ['layout', '词条顺序'], ['files', '导入导出']];

/** options.onClose：关掉后做什么（默认重画当前页）；options.inside：盖在哪个没存完的页面上。 */
export function openWorkshop(el, { data: { prompts: api, capabilities, getSettings }, ui }, initial, { onClose = () => ui.refresh(), inside = '' } = {}) {
    if (getSettings?.().developerMode !== true) { ui.toast('请先在高级设置开启开发者模式'); return; }
    const local = capabilities?.localTools;
    const root = el.closest('#bp-live-root');
    const doc = root.ownerDocument, win = doc.defaultView;
    const box = doc.createElement('dialog');
    box.className = 'lv-workshop';
    box.setAttribute('aria-label', '提示词后台');
    box.innerHTML = `<header></header><div class="lv-w-grid"><nav aria-label="分册"></nav><section></section><article tabindex="-1"></article></div><output role="status"></output>`;
    root.append(box);
    const find = selector => box.querySelector(selector);
    const left = find('section'), right = find('article'), status = find('output');
    const controller = new AbortController();
    let modules, all, item, draft, original, field, page = '', full = false, busy = false;
    let listScroll = 0, query = '', shelf = 'often', contactId, plan, timer, hold, pressed, scroll = 0, caret = [0, 0];
    const dirty = () => draft && Object.keys(draft).some(k => draft[k] !== original[k]);
    const leave = () => !dirty() || win.confirm('还有改动没保存，放弃这些改动吗？');
    const beforeUnload = e => { if (dirty()) { e.preventDefault(); e.returnValue = true; } };
    function dispose() {
        if (controller.signal.aborted) return;
        controller.abort();
        win.clearTimeout(timer);
        win.clearTimeout(hold);
        win.removeEventListener('beforeunload', beforeUnload);
        box.close();
        box.remove();
    }
    function note(message = '') {
        win.clearTimeout(timer);
        status.textContent = message;
        if (message) timer = win.setTimeout(() => { status.textContent = ''; }, 5000);
    }
    function refresh() {
        modules = api.modules();
        all = modules.flatMap(m => m.templates);
    }
    function list() {
        find('[data-list]').innerHTML = library(modules, query, item?.id, shelf);
    }
    const tools = () => TOOLS.map(([key, name]) => btn(key, name, chosen(page === key))).join('') + btn('resetAll', '全部恢复默认', 'class="lv-w-danger"');
    function rail() {
        const nav = find('nav'), left = nav.scrollLeft;
        nav.innerHTML = shelves(modules).map(s => `<button type="button" data-do="shelf:${esc(s.id)}" ${chosen(!query.trim() && s.id === shelf)}>${esc(s.title)}<small>${s.items.length}</small>${s.book && s.changed ? '<i title="有改动"></i>' : ''}</button>`).join('')
            + `<div class="lv-w-tools">${tools()}</div>`;
        nav.scrollLeft = left;
    }
    function home() {
        if (left.clientHeight) listScroll = left.scrollTop;
        rail();
        const persona = api.persona();
        left.innerHTML = `<input type="search" aria-label="搜索名字或正文" placeholder="搜名字，或正文里的一句话" value="${esc(query)}">
        ${shelf === 'often' ? `<div class="lv-w-line">回信篇幅 <div class="lv-w-seg">${['少','常','多','随性'].map((s, i) => {
            const amount = ['less','normal','more','free'][i];
            return btn('amount:' + amount, s, chosen(api.getAmount() === amount));
        }).join('')}</div></div>
        ${picker('persona', '主脑人格', all.filter(t => t.persona).map(t => [t.id, t.persona]), persona)}` : ''}
        <div data-list>${library(modules, query, item?.id, shelf)}</div>
        <div class="lv-w-tools">${tools()}</div>`;
        left.scrollTop = listScroll;
    }
    function head() {
        box.classList.toggle('lv-w-detail', !!page);
        box.classList.toggle('lv-w-full', full);
        const changed = all.filter(t => t.overridden).length, stale = all.filter(t => t.stale).length;
        const name = full ? esc(title(item)) : '提示词后台';
        find('header').innerHTML = (page ? btn('back', '返回', 'class="lv-w-back"') : '')
            + `<strong>${name}${full ? '' : `<small>共 ${all.length} 条，${changed ? `改过 ${changed} 条${stale ? `，${stale} 条的默认有更新` : ''}` : '都是默认写法'}</small>`}</strong>`
            + (full ? btn('full', '退出全屏') : btn('close', '关闭'));
    }
    function clear() {
        page = '';
        item = draft = original = plan = null;
        full = false;
        scroll = 0;
        caret = [0, 0];
    }
    function edit(id) {
        clear();
        page = 'edit';
        item = all.find(t => t.id === id);
        draft = values(item.fields);
        original = { ...draft };
        field = Object.keys(draft)[0];
        paint();
    }
    function editor() {
        return `<div class="lv-w-sheet lv-w-editor">
            <h2>${esc(title(item))}${item.overridden ? '<i>已改</i>' : ''}</h2>
            <p>${esc(item.purpose)}<small>${esc(item.stage)}</small></p>
            ${item.locked ? '<blockquote>主脑人格由作者写定，这里只能看。想换一种，到「常用」或主脑资料里挑。</blockquote>' : ''}${item.stale ? `<blockquote>你改过这条之后，默认写法又更新了，现在用的还是你的版本。${bar(btn('diff', '看看差在哪') + btn('keep', '继续用我的'))}</blockquote>` : ''}${item.tips ? `<blockquote>${esc(item.tips)}</blockquote>` : ''}
            ${bar((Object.keys(draft).length === 1 ? '' : Object.keys(draft).map(k => btn('tab:' + k, names[k], chosen(k === field))).join('')) + '<small data-count></small>' + (item.locked ? '' : btn('full','全屏写')))}
            <textarea data-body maxlength="12000" spellcheck="false" ${item.locked ? 'readonly' : ''} aria-label="${names[field]}"></textarea>
            ${item.variables.length ? '<small>会自动填进来的内容：点一下插入，长按看现在是什么</small><div class="lv-w-bar lv-w-vars">' + item.variables.map((v,i) =>
                btn('var:' + i, v.label, 'data-var="' + i + '" title="按住或按 Shift 和回车查看内容"')).join('') + '</div>' : ''}
        </div>${item.locked ? bar(btn('preview','看真实请求')) : bar(btn('diff','和默认比') + btn('preview','看真实请求') + (item.overridden ? btn('reset','恢复默认') : '') + '<small data-state></small>' + btn('save','保存',primary + ' title="Ctrl + S"'))}`;
    }
    function paint() {
        if (left.clientHeight) listScroll = left.scrollTop;
        head();
        left.scrollTop = listScroll;
        home();
        if (!page) right.innerHTML = '<p>选一条，就能在这里改。</p>';
        if (page === 'sets') right.innerHTML = setsView(api.sets.list());
        if (page === 'edit') {
            right.innerHTML = editor();
            const area = find('[data-body]');
            area.value = draft[field];
            area.setSelectionRange(...caret);
            area.scrollTop = scroll;
            state();
        }
        if (page === 'diff') right.innerHTML = '<div class="lv-w-sheet"><h2>' + esc(title(item)) + '</h2><p>− 默认写法　＋ 现在的写法</p>'
            + Object.entries(draft).map(([k, text]) => `<h3>${names[k]}</h3>${text === item.fields[k].default ? '<p>和默认一样</p>' : compareLines(item.fields[k].default, text)}`).join('')
            + '</div>' + bar(btn('back','继续编辑') + btn('reset','恢复这条默认'));
        if (page === 'preview') {
            contactId ??= api.contacts()[0]?.id;
            right.innerHTML = '<div class="lv-w-sheet"><h2>' + esc(title(item)) + '</h2>'
                + requestView(api.preview(item.id, { contactId, draft }), api.contacts(), contactId)
                + '<div data-reply class="lv-copy" role="status"></div></div>'
                + bar(btn('trial','试一句 · 会请求一次模型',primary));
        }
        if (page === 'labels') {
            right.innerHTML = '<div class="lv-w-sheet"><h2>小标题表</h2><p>左边是默认写法。清空右边就只保留内容。</p>'
                + Object.entries(api.labels()).map(([k,v]) => `<label class="lv-w-label">${esc(v.default)}<textarea maxlength="12000" rows="2" data-label="${esc(k)}">${esc(draft[k])}</textarea></label>`).join('')
                + '</div>' + bar(btn('defaultLabels','填回默认') + '<small data-state></small>' + btn('saveLabels','保存',primary));
            state();
        }
        if (page === 'files') right.innerHTML = `<div class="lv-w-sheet"><h2>导入导出</h2><h3>导出</h3>${bar(btn('export','只导出改过的') + btn('exportAll','导出整套'))}
            <h3>导入</h3><p>只导入改过的会保留其余内容。整套导入会替换提示词、小标题和词条顺序。</p>
            <input aria-label="选择提示词文件" type="file" accept=".json,application/json">
            ${plan ? '<h3>将更改 ' + plan.changes.length + ' 项</h3>' + plan.changes.map(s => '<p>' + esc(s) + '</p>').join('') : ''}</div>
            ${bar(btn('setImport','只存成方案',plan ? '' : 'disabled') + btn('apply','导入并换上',plan?.changes.length ? primary : 'disabled'))}`;
        if (page && !find('.lv-w-grid').inert) right.focus({ preventScroll: true });
    }
    function state() {
        const mark = find('[data-state]'); // 锁住的词条没有保存键
        if (mark) { mark.textContent = dirty() ? '未保存' : ''; mark.nextElementSibling.disabled = !dirty(); }
        const count = find('[data-count]');
        if (count) count.textContent = `${Array.from(draft[field]).length} 字`;
    }
    function back() {
        if (full) full = false;
        else if (['preview','diff'].includes(page)) page = 'edit';
        else if (!leave()) return;
        else if (!page || initial && item?.id === initial) { dispose(); onClose(); return; }
        else clear();
        paint();
    }
    function inspect(i) {
        const v = item.variables[i];
        const token = '{{' + v.name + '}}';
        const probe = { ...draft, [field]: '⟦' + token + '⟧\n' + draft[field] };
        const preview = api.preview(item.id, { draft: probe, contactId });
        const value = preview.messages.map(m => m.content).join('\n').match(/⟦([\s\S]*?)⟧/);
        win.alert(v.label + '\n本次预览中填入的内容\n' + (value?.[1] || '暂无内容'));
    }
    async function act(action) {
        const [key, arg] = action.split(':');
        const area = find('[data-body]');
        if (area) { caret = [area.selectionStart, area.selectionEnd]; scroll = area.scrollTop; }
        if (key === 'back') return back();
        if (key === 'close') { if (leave()) { dispose(); onClose(); } return; }
        if (key === 'shelf') {
            shelf = arg;
            query = '';
            listScroll = 0;
            left.scrollTop = 0;
            return home();
        }
        if (key === 'full') { full = !full; head(); area.focus(); area.scrollIntoView({ block: 'nearest' }); return; }
        if (key === 'tab') { field = arg; caret = [0,0]; scroll = 0; return paint(); }
        if (key === 'var') {
            if (pressed) { pressed = false; return; }
            const token = '{{' + item.variables[arg].name + '}}';
            if (area.value.length - caret[1] + caret[0] + token.length > area.maxLength) return note('正文最多 12000 字。');
            area.setRangeText(token, ...caret, 'end');
            area.focus();
            draft[field] = area.value;
            return state();
        }
        if (['edit','sets','labels','files','layout'].includes(key)) {
            if (!leave() || key === 'layout' && inside && !win.confirm(`会离开${inside}，那边没保存的改动会丢。继续吗？`)) return;
            if (key === 'layout') { dispose(); return ui.navigate('prompt-layout'); }
            if (key === 'edit') return edit(arg);
            clear();
            page = key;
            if (key === 'labels') { draft = values(api.labels()); original = { ...draft }; }
            return paint();
        }
        if (key === 'defaultLabels') {
            for (const [k,v] of Object.entries(api.labels())) draft[k] = v.default;
            return paint();
        }
        if (key === 'contact') { contactId = action.slice(8); return paint(); }
        if (key === 'diff' || key === 'preview') { page = key; return paint(); }
        if (key === 'trial') {
            if (!win.confirm('发给模型试一次？结果只在这里显示，不会写进聊天。')) return;
            const reply = find('[data-reply]');
            reply.textContent = '';
            reply.textContent = await api.tryOnce(item.id, { contactId, draft }, controller.signal) || '没有收到文字。';
            reply.scrollIntoView({ block: 'nearest' });
            return;
        }
        if (key === 'export' || key === 'exportAll') {
            const bundle = api.exportBundle();
            if (key === 'export') {
                delete bundle.defaults;
                bundle.partial = true;
                const defaults = api.normalizeBundle({}).layouts;
                for (const k of Object.keys(defaults)) if (JSON.stringify(defaults[k]) === JSON.stringify(bundle.layouts[k])) delete bundle.layouts[k];
            }
            return ui.download(key === 'export' ? '改过的提示词.json' : '整套提示词.json', JSON.stringify(bundle,null,2));
        }
        if (key === 'setExport') {
            const bundle = api.sets.export(arg);
            return ui.download(bundle.name.replace(/[\\/:*?"<>|]/g, ' ') + '.json', JSON.stringify(bundle, null, 2));
        }
        if (key.startsWith('set')) {
            const set = api.sets.list().find(entry => entry.id === arg);
            let done = '已保存';
            if (key === 'setSave') {
                const name = find('[data-set-name]');
                if (!name.value.trim()) { name.focus(); return note('先给方案起个名字。'); }
                await api.sets.save(name.value);
            } else if (key === 'setApply') {
                if (!win.confirm(`换上「${set.name}」？现在这套会自动存成「应用前的样子」。`)) return;
                await api.sets.apply(arg);
                done = `已换上「${set.name}」`;
            } else if (key === 'setRename') {
                const name = win.prompt('方案名字', set.name);
                if (!name?.trim()) return;
                await api.sets.rename(arg, name);
            } else if (key === 'setRemove') {
                if (!win.confirm(`删除方案「${set.name}」？现在用着的写法不受影响。`)) return;
                await api.sets.remove(arg);
                done = '已删除';
            } else if (key === 'setImport') {
                await api.sets.import({ ...plan.bundle, name: plan.name });
                plan = null;
                page = 'sets';
                done = '已存成方案，还没换上';
            }
            refresh();
            paint();
            return note(done);
        }
        if (key === 'save') {
            const warnings = api.lint(item.id, draft).map(w => w.message.replace(/^(system|user|text) /, (_, k) => names[k] + ' '));
            if (Object.values(draft).some(v => !v.trim())) warnings.push('空白的正文会恢复默认。');
            if (warnings.length && !win.confirm(warnings.join('\n') + '\n仍然保存吗？')) return;
            await api.save(item.id, draft);
        } else if (key === 'keep') {
            if (dirty()) return note('先保存或放弃现在的改动。');
            await api.save(item.id, {});
        } else if (key === 'saveLabels') {
            await api.saveLabels(Object.fromEntries(Object.entries(draft).filter(([k,v]) => v !== original[k])));
            original = { ...draft };
        } else if (key === 'reset') {
            if (!win.confirm('恢复这条的默认写法？未保存的改动也会丢失。')) return;
            await api.reset([item.id]);
        } else if (key === 'resetBook' || key === 'resetAll') {
            const book = modules.find(m => m.id === arg);
            if (!leave() || !win.confirm('确定恢复' + (book ? '「' + book.title + '」全册' : '全部提示词、小标题和词条顺序') + '的默认写法吗？')) return;
            await api.reset(book?.templates.map(t => t.id));
            clear();
        } else if (key === 'apply') {
            await api.importBundle(plan.bundle);
            clear();
        } else if (key === 'amount') await api.setAmount(arg);
        else if (key === 'persona') await api.setPersona(arg);
        refresh();
        if (key === 'save' || key === 'keep') {
            item = all.find(t => t.id === item.id);
            original = values(item.fields);
            draft = { ...original };
            paint();
        } else if (key === 'reset') edit(item.id);
        else if (key === 'amount' || key === 'persona') home();
        else paint();
        note(key.startsWith('reset') ? '已恢复默认' : '已保存');
    }
    async function run(fn) {
        if (busy) return;
        busy = true;
        const pending = win.setTimeout(() => {
            find('.lv-w-grid').inert = true;
            win.clearTimeout(timer);
            status.textContent = '处理中…';
        }, 120);
        try {
            await fn();
            if (status.textContent === '处理中…') note();
        } catch (e) {
            if (page === 'preview' && !find('[data-pick=contact]')) { page = 'edit'; paint(); }
            note(/[一-鿿]/.test(e.message) ? e.message : '没做成，请检查文件或接好的模型，再试一次。');
        } finally {
            win.clearTimeout(pending);
            busy = false;
            find('.lv-w-grid').inert = false;
        }
    }
    box.onclick = e => {
        const button = e.target.closest('[data-do]');
        if (button) run(() => act(button.dataset.do));
    };
    box.oninput = ({ target: t }) => {
        if (t.type === 'search') { query = t.value; list(); rail(); }
        if (t.hasAttribute('data-body') || t.dataset.label) {
            draft[t.dataset.label || field] = t.value;
            state();
        }
    };
    box.onchange = ({ target: t }) => {
        if (t.files?.length) run(async () => {
            plan = null;
            const file = t.files[0];
            try {
                if (file.size > 12000000) throw new Error('文件太大，请检查是否选对文件。');
                const raw = JSON.parse(await file.text());
                plan = { ...importPlan(api, raw, all), name: String(raw.name || file.name.replace(/\.json$/i, '')).slice(0, 100) };
            } finally { paint(); }
        });
    };
    box.onpointerdown = e => {
        pressed = false;
        const i = e.target.dataset.var;
        if (i != null) hold = win.setTimeout(() => { pressed = true; run(() => inspect(i)); }, 550);
    };
    box.onpointerup = box.onpointercancel = box.onpointerout = () => win.clearTimeout(hold);
    box.oncontextmenu = e => { if (e.target.dataset.var != null) e.preventDefault(); };
    box.onkeydown = e => {
        e.stopPropagation();
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            const save = find('[data-do=save], [data-do=saveLabels]');
            if (save && !save.disabled) run(() => act(save.dataset.do));
            return;
        }
        if (e.shiftKey && e.key === 'Enter' && e.target.dataset.var != null) {
            e.preventDefault();
            run(() => inspect(e.target.dataset.var));
        }
    };
    box.oncancel = e => { e.preventDefault(); if (!busy) back(); };
    ui.onRefresh?.(() => { if (getSettings().developerMode !== true) { dispose(); onClose(); } });
    ui.onLeave?.(dispose);
    win.addEventListener('beforeunload', beforeUnload);
    refresh();
    if (initial) edit(initial); else paint();
    box.showModal();

}
