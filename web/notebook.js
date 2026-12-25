import { startLife } from '../src/apps/life-view.js';
import { BACKUP_WARNING } from '../src/apps/kit.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const button = (op, title, primary = false) => `<button type="button" data-book="${op}" class="lv-btn ${primary ? 'lv-primary' : 'lv-paperbtn'}">${title}</button>`;
const option = (id, name, selected) => `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(name)}</option>`;
const row = (op, title, subtitle, icon = '') => `<button class="lv-btn lv-book-row" data-book="${op}">${icon}<span><b>${esc(title)}</b><small>${esc(subtitle)}</small></span>›</button>`;
const mark = '<img src="./icon.png" alt="">';
const seen = 'blueprint-live-guide';
let install;
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); install = event; });

export function mountNotebook(root, api, shell, status) {
    const { lines, cards, storage } = api.local;
    const page = root.querySelector('.lv-page');
    const panel = document.createElement('section');
    panel.className = 'lv-book';
    panel.hidden = true;
    const entry = document.createElement('button');
    entry.className = 'lv-btn lv-book-open';
    entry.textContent = '手札';
    entry.dataset.book = 'menu';
    root.querySelector('.lv-clock').before(entry);
    page.before(status, panel);
    const $ = selector => panel.querySelector(selector);
    const online = () => api.getSettings().appearance.themePack?.appearance?.onlineAssets !== false;
    const assets = () => `<label><input type="checkbox" name="assets" ${online() ? 'checked' : ''}> 联网取壁纸、字体等美化素材</label>`;
    const sync = () => {
        root.toggleAttribute('data-readonly',storage.readOnly);
        status.textContent = [storage.readOnly && '此页只读。请在先打开的标签页编辑，或关闭它后刷新。', !navigator.onLine && '没有网络，发不出消息。旧聊天仍可翻看。'].filter(Boolean).join(' ');
    };
    sync();
    addEventListener('online', sync);
    addEventListener('offline', sync);
    let request, current, json, route, revision = 0;
    function close() {
        revision++;
        request?.abort();
        panel.hidden = true;
        panel.replaceChildren();
        page.inert = false;
        entry.textContent = '手札';
        json = current = null;
    }
    panel.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            close();
        }
    });
    const guard = new MutationObserver(() => {
        if (root.dataset.locked === 'yes' && !panel.hidden) close();
    });
    guard.observe(root, { attributes: true, attributeFilter: ['data-locked'] });
    const note = text => { if ($('output')) $('output').textContent = text; };
    const run = async action => {
        const version = revision;
        try { await action(); }
        catch (error) {
            if (version !== revision) return;
            const message = error.name === 'AbortError' ? '已停止' :
                /timeout|超时/i.test(error.code + error.name + error.message) ? '等了太久，请检查网络或延长超时。' :
                /[\u4e00-\u9fff]/.test(error.message) ? error.message : '没能完成，请核对文件或接口地址后重试。';
            note(message);
            $('output')?.scrollIntoView?.({ block:'nearest' });
        }
    };
    function frame(title, desc, html, step = 0) {
        shell.closeSheet();
        page.inert = true;
        panel.hidden = false;
        panel.dataset.route = route;
        entry.textContent = '返回';
        panel.innerHTML = `<header><span>${step ? '初见　0' + step + ' / 03' : '蓝图　/　手札'}</span>
            ${button(step ? 'skip' : route === 'menu' ? 'close' : 'menu', step ? '跳过' : route === 'menu' ? '合上' : '目录')}</header>
            <article>${step === 1 || step === 3 ? `<div class="lv-book-title"><h1>${title}</h1>${mark}</div>` : `<h1>${title}</h1>`}<p>${desc}</p>${html}<output role="status"></output></article>`;
        panel.scrollTop = 0;
    }
    function lineForm(first, id) {
        const list = lines.list();
        const sel = lines.selection();
        const line = list.find(x => x.id === (id ?? sel.chat)) ?? (id === 'new' ? {} : list[0] ?? {});
        const options = selected => list.map(x => option(x.id, x.name || x.model || '未命名', selected)).join('');
        const roles = ['对话','后台','识图'].map((name,i) => {
            const role = ['chat','background','vision'][i];
            const fallback = role === 'vision' ? '未设置' : '跟随对话';
            return `<label>${name}<select data-role="${role}">${i ? option('', fallback, sel[role]) : ''}${options(sel[role])}</select></label>`;
        }).join('');
        frame(first ? '接上模型' : '接口线路', '使用 OpenAI 兼容接口。密钥只存在这台设备的浏览器里，导出备份不带。', `
        <form autocomplete="off" data-id="${esc(line.id)}">
        ${first ? '' : `<div>${list.length ? `<select aria-label="编辑线路" name="edit">${options(line.id)}${line.id ? '' : option('new','新线路','new')}</select>` : ''}${button('new','＋ 新增')}</div>
        <label>线路名<input name="name" value="${esc(line.name)}" placeholder="日常聊天"></label>`}
        <label>接口地址<input type="url" required name="url" placeholder="本机 http://127.0.0.1:11434/v1" value="${esc(line.url)}"></label>
        <small>OpenAI 兼容服务填到 /v1，DeepSeek 可填服务根地址。</small>
        <label>密钥<input type="password" name="key" autocomplete="new-password" placeholder="${line.hasKey ? '••••••••　留空保留' : '本地模型可留空'}"></label>
        ${line.hasKey ? '<label><input type="checkbox" name="clear"> 清除已存密钥</label>' : ''}
        <label>模型<div><input required name="model" list="lv-models" placeholder="手填模型名" value="${esc(line.model)}">${button('models','拉取列表')}</div></label>
        <datalist id="lv-models"></datalist>
        ${first ? assets() : `<div class="lv-book-cols">
        <label>温度<input name="temperature" type="number" step=".1" min="0" max="2" required value="${line.temperature ?? .8}"></label>
        <label>最大回复<input name="maxTokens" type="number" min="1" placeholder="留空不限" value="${line.maxTokens ?? ''}"></label>
        <label>超时（秒）<input name="timeout" type="number" min="1" max="600" required step=".001" value="${(line.timeoutMs ?? 120000)/1000}"></label></div>`}
        <div>${button('test','测一下')}${button('stop','停止')}${button(first ? 'next' : 'save',first ? '保存并继续' : '保存线路',true)}</div>
        ${first ? button('two','稍后再接 →') : line.id ? button('delete','删除此线路') : ''}
        </form>${!first && list.length ? '<h2>各用哪条线路</h2><div class="lv-book-cols">'+roles+'</div>' : ''}`, first ? 1 : 0);
        $('[data-book=stop]').hidden = true;
        $('form').onsubmit = e => { e.preventDefault(); $('button[data-book="'+(first?'next':'save')+'"]').click(); };
    }
    async function lineAction(op) {
        const form = $('form'), field = form.elements;
        if (op === 'models' ? !field.url.reportValidity() : !form.reportValidity()) return;
        if (op !== 'models' && !field.model.value.trim()) return note('请选择或填写模型名。');
        const old = lines.list().find(x => x.id === form.dataset.id);
        const url = field.url.value.trim();
        if (!/^https?:\/\//i.test(url)) return note('地址请从 http:// 或 https:// 开始填写。');
        if (old?.hasKey && old.url !== url && !field.key.value && !field.clear?.checked) {
            return note('换地址时请重新填写密钥，或勾选清除，避免把旧密钥发往别处。');
        }
        const data = { ...old, url, key: field.key.value || (field.clear?.checked ? '' : undefined),
            name: field.name?.value || old?.name || field.model.value || '日常', model: field.model.value.trim() };
        if (field.timeout) Object.assign(data, { timeoutMs: field.timeout.value * 1000, temperature: +field.temperature.value, maxTokens: +field.maxTokens.value });
        request?.abort();
        const { signal } = request = new AbortController();
        if (op === 'models') {
            note('正在读取模型…');
            const names = await lines.models(old?.id, { signal, input:data });
            signal.throwIfAborted();
            return showModels(form, names);
        }
        const id = await lines.save(data, old?.id);
        signal.throwIfAborted();
        form.dataset.id = id;
        field.key.value = '';
        if (field.clear) field.clear.checked = false;
        field.key.placeholder = data.key || (data.key == null && old?.hasKey) ? '••••••••　留空保留' : '本地模型可留空';
        if (!lines.selection().chat || op === 'next') await lines.select('chat', id);
        if (op === 'next') return open('two');
        if (op === 'save') { await open('lines',id); return note('已保存'); }
        note('已保存，正在连接…');
        if (op === 'test') {
            if (route === 'lines') {
                lineForm(false,id);
                $('[data-book=stop]').hidden = false;
                note('已保存，正在连接…');
            }
            try { await lines.test(id,signal); }
            finally { if (route === 'lines') $('[data-book=stop]').hidden = true; }
            signal.throwIfAborted();
            return note('接通了，线路已保存。');
        }
    }
    function showModels(form,names) {
        const field = form.elements;
        $('datalist').innerHTML = names.map(name => option(name,name)).join('');
        if (!field.model.value) field.model.value = names[0] || '';
        if (names.length) {
            const select = document.createElement('select');
            select.setAttribute('aria-label','选择模型');
            select.innerHTML = option('', '从列表选择模型') + $('datalist').innerHTML;
            select.onchange = () => { if (select.value) field.model.value = select.value; };
            form.querySelector('select[aria-label="选择模型"]')?.remove();
            $('datalist').after(select);
        }
        note(names.length ? '取到 ' + names.length + ' 个模型，点模型框可换。' : '没有找到模型，请手填。');
    }
    async function open(where, id) {
        request?.abort();
        const version = ++revision;
        route = where;
        if (where === 'menu') {
            const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
            frame('我的手札','线路、角色与存档，都收在这一册。',
                row('lives','人生列表','回到主脑与各段人生') +
                (storage.readOnly ? '' : row('lines','接口线路','对话、后台与识图') + row('cards','角色卡库','导入或翻看一张卡') +
                row('backup','数据与备份','把这部手机带走') + row('one','重看初次引导','三步开篇') + assets()) +
                (install ? button('install','装到桌面') : apple && !navigator.standalone ? '<p>在 Safari 中点「分享 → 添加到主屏幕」。</p>' : ''));
        } else if (where === 'lines' || where === 'one') lineForm(where === 'one',id);
        else if (where === 'two') frame('认识主脑','人生列表里，置顶的那位就是主脑。',`
            <section>${mark}<h2>主脑</h2><p>不知道从哪儿写起，可以问我。<br>换一段人生，我也还在这里。</p></section>
            <p>${lines.list().some(x=>x.model) ? '线路已保存，随时可以聊。' : '在手札里接好线路，就能聊天。'}</p>
            <div>${button('one','上一步')}${button('brain','去聊聊')}${button('three','下一步',true)}</div>`,2);
        else if (where === 'three') frame('开始一段人生','每段人生都有自己的朋友、聊天和日程。',
            row('cards','导入角色卡','从 PNG 或 JSON 开篇') + row('write','自己写一位','写下名字和你认识的那个人') +
            row('backup','导入备份','接着上次的日子过') + button('two','上一步'),3);
        else if (where === 'write') frame('自己写一位','留白的部分，往后慢慢补。',
            '<label>名字<input required name="person" maxlength="40"></label><label>人设<textarea rows="6" name="persona"></textarea></label>'+button('begin','开启人生',true));
        else if (where === 'cards') {
            const list = await api.listCards();
            if (version !== revision) return;
            frame('角色卡库','选一张卡，翻看名字和故事。',
                '<label class="lv-drop">＋　选文件，或拖到这里<small>PNG · JSON</small><input type="file" accept=".json,.png" hidden></label>' +
                list.map((c,i) => row('card',c.name,'查看角色卡', c.avatarUrl?.startsWith('data:image/') ? '<img alt="" src="'+esc(c.avatarUrl)+'">' : mark).replace('data-book','data-index="'+i+'" data-book')).join(''));
            panel.querySelectorAll('[data-index]').forEach(b => b.dataset.id = list[b.dataset.index].avatar);
        } else if (where === 'card') {
            const card = await api.readCard(id);
            if (version !== revision) return;
            current = card;
            const lives = api.lives.list();
            frame(esc(card.name),'角色卡 · 预览',`
                <p class="lv-description">${esc([card.description,card.personality,card.scenario,card.first_mes].filter(Boolean).join('\n\n') || '暂无介绍')}</p>
                ${button('begin','从卡开启人生',true)}
                ${lives.length ? '<label>加入已有人生<select name="life">'+lives.map(l=>option(l.lifeId,l.name,api.context.get().lifeId)).join('')+'</select></label>'+button('add','加入通讯录') : ''}
                <div>${button('cards','返回卡库')}${button('remove','删除卡片')}</div>`);
        } else if (where === 'backup') {
            frame('数据与备份','存档留在当前浏览器。换设备、换端口或清理数据前，先留一份。',`
                <section><small>此站点已用空间</small><h2 data-size>正在估算…</h2></section>
                <label><input name="images" type="checkbox" checked> 包含图片</label>
                ${button('export','导出整机备份',true)}<p>含人生、主脑和角色卡。线路与密钥留在本机。</p>
                <p class="lv-warning" data-backup-warning hidden></p>
                ${button('image-cleanup','清理没人用的图')}<p class="lv-note" data-image-cleanup hidden></p>
                <label class="lv-drop">选择备份并预览<input hidden type="file" accept=".json"></label>`);
            void api.backup.nearLimit().then(warn => {
                if (!warn || version !== revision) return;
                const hint = $('[data-backup-warning]');
                hint.textContent = BACKUP_WARNING;
                hint.hidden = false;
            }).catch(() => {});
            const estimate = await storage.estimate();
            if (version === revision) $('[data-size]').textContent = estimate ? (estimate.usage/1048576).toFixed(2)+' MB' : '浏览器未提供';
        }
    }
    const finish = path => {
        localStorage.setItem(seen,'1');
        close();
        if (path) shell.navigate(path);
    };
    async function read(file) {
        if (!file || storage.readOnly) return;
        const version = revision;
        if (route === 'cards') {
            const card = await cards.import(file);
            if (version === revision) await open('card',card.avatar);
        } else if (route === 'backup') {
            const content = await file.text();
            if (version !== revision) return;
            const p = api.backup.preview(content);
            json = content;
            route = 'preview';
            frame('导入前预览',esc(p.lives.join('、') || '没有独立人生'),`
                <h2>${p.lives.length} 段人生 · ${p.cards} 张卡 · ${p.brain ? '含' : '无'}主脑</h2>
                <p>另存会新增人生，保留当前人生与主脑。同编号的卡会更新。</p>${button('copy','另存',true)}
                <p>覆盖会替换本机所有人生、主脑和卡库。旧记录无法找回。</p>${button('replace','覆盖')}${button('backup','取消')}`);
        }
    }
    async function act(op, id) {
        if (root.dataset.locked === 'yes') return;
        switch (op) {
            case 'close': case 'skip': return finish();
            case 'lives': return finish('lives');
            case 'brain': {
                const contact = await api.brain.open({ from:'lives', online });
                return finish('chat/'+contact);
            }
            case 'new': return open('lines','new');
            case 'delete':
                if (confirm('删除这条线路和密钥？')) { await lines.remove($('form').dataset.id); await open('lines'); }
                return;
            case 'stop': request?.abort(); return note('已停止');
            case 'save': case 'next': case 'test': case 'models': {
                const stop = $('[data-book=stop]');
                stop.hidden = !['test','models'].includes(op);
                try { return await lineAction(op); }
                finally { stop.hidden = true; }
            }
            case 'begin':
                if (route === 'write') {
                    const name = $('input').value.trim();
                    if (!name) return note('请先写下名字。');
                    await startLife(api,{ name, description:$('textarea').value });
                } else await startLife(api,current);
                return finish('home');
            case 'add': {
                const contact = await cards.addToLife($('select').value,current.avatar);
                return finish('chat/'+contact);
            }
            case 'remove':
                if (confirm('从卡库删除？已有人生和人设会保留，关联的世界书将停止生效。')) { await cards.remove(current.avatar); await open('cards'); }
                return;
            case 'export': {
                const content = await api.backup.export({ images:$('[name=images]').checked });
                const link = document.createElement('a');
                link.href = URL.createObjectURL(new Blob([content],{type:'application/json'}));
                link.download = '蓝图Live-'+new Date().toISOString().slice(0,10)+'.json';
                link.click();
                setTimeout(()=>URL.revokeObjectURL(link.href),30000);
                return;
            }
            case 'image-cleanup': {
                const version = revision;
                await api.imageCleanup.scan();
                if (version === revision) {
                    const hint = $('[data-image-cleanup]');
                    hint.textContent = '本机图片随存档保存，没有可以单独清理的图片。';
                    hint.hidden = false;
                }
                return;
            }
            case 'copy': case 'replace':
                if (op === 'replace' && !confirm('确定用备份覆盖本机所有人生、主脑和卡库？此操作无法撤销。')) return;
                await api.backup.import(json,{mode:op,confirm:true});
                finish('lives');
                return shell.toast('备份已导入');
            case 'install': await install.prompt(); install = null; return open('menu');
            default: return open(op,id);
        }
    }
    root.addEventListener('click', e => {
        const local = e.target.closest('[data-local-book]');
        if (local && !storage.readOnly && root.dataset.locked !== 'yes') {
            void run(() => open(local.dataset.localBook));
            return;
        }
        const b = e.target.closest('[data-book]');
        if (!b || (b !== entry && !panel.contains(b)) || b.disabled) return;
        if (b === entry && !panel.hidden) return finish();
        b.disabled = true;
        void run(()=>act(b.dataset.book,b.dataset.id)).finally(()=>{ b.disabled = false; });
    });
    panel.onchange = e => run(async () => {
        const el = e.target;
        if (el.type === 'file') { const file = el.files[0]; el.value = ''; await read(file); }
        if (el.name === 'assets') await shell.setAppearance({onlineAssets:el.checked});
        if (el.name === 'edit') await open('lines',el.value);
        if (el.dataset.role) { await lines.select(el.dataset.role,el.value); note('线路选择已保存'); }
    });
    panel.ondragover = e => e.preventDefault();
    panel.ondrop = e => { e.preventDefault(); void run(()=>read(e.dataTransfer.files[0])); };
    if (!storage.readOnly && !localStorage.getItem(seen) && root.dataset.locked !== 'yes') {
        const requested = new URLSearchParams(location.search).get('screen');
        if (!requested || requested === 'lives') void open('one');
    }
    return () => {
        guard.disconnect();
        close();
        removeEventListener('online',sync);
        removeEventListener('offline',sync);
    };
}
