import { SCENES, describeBlock, makeId, memoryFor, shownName } from '../../../src/apps/kit.js';
import { buildLayoutPreview } from '../../../src/apps/prompt-preview.js';
import { btn, esc, heading, icon } from '../parts.js';
import { showError, wire } from './shared.js';
import { openWorkshop } from './prompt-workshop.js';
import { showPromptPreviewSheet } from './contact-profile.js';

const groups = {
    '头尾': 'edge', '档案': 'file', '聊天记录': 'phone', '记忆 · 设定卡': 'card', '记忆 · 我和 TA': 'us',
    '记忆 · 正文': 'story', '记忆 · 手机': 'phone', '任务': 'task', '风格': 'voice', '最新输入': 'input', '自定义': 'custom',
};
const roleNames = { system: '系统', user: '用户', assistant: 'AI' };
const sceneGroups = [['聊天', ['dm', 'group', 'brain', 'morning', 'daily']], ['线下模式与相处', ['stage', 'novel', 'call', 'stay', 'letter', 'trip', 'diary', 'heart']]];
sceneGroups.push(['后台任务', Object.keys(SCENES).filter(id => !sceneGroups.some(([, ids]) => ids.includes(id)))]);
const handle = '<svg width="16" height="22" viewBox="0 0 16 22" fill="currentColor" aria-hidden="true">'
    + [5, 11, 17].map(y => `<circle cx="5" cy="${y}" r="1.5"/><circle cx="11" cy="${y}" r="1.5"/>`).join('') + '</svg>';

const toggle = (b, i) => b.always || b.locked ? '' : `<button type="button" role="switch" class="lv-brick-toggle" aria-checked="${b.enabled}" aria-label="启用${esc(b.title)}" data-act="toggle:${i}"><i></i></button>`;

// 有模板的词条点开就能改；资料类词条告诉你内容从哪来。
function details(b, i, last, entry, draft, memory) {
    const move = (op, label, disabled) => `<button type="button" class="lv-brick-step" aria-label="${label}${esc(b.title)}" data-act="${op}:${i}" ${disabled ? 'disabled' : ''}>${label}</button>`;
    const moves = b.locked ? '' : move('up', '上移', i === 1) + move('down', '下移', i === last - 1);
    const sent = b.text ? `<pre>${esc(b.text)}</pre>` : `<p>${b.enabled ? '这一轮没有内容，自动跳过。' : '已关闭，不发送。'}</p>`;
    if (!entry) return `<div class="lv-brick-more">
        ${memory ? `<p class="lv-brick-from">${esc(memory.rule)}<br>内容来自：${esc(memory.from)}</p>` : ''}
        ${b.count != null ? `<strong>这一轮带了 ${b.count} 条</strong>` : ''}${sent}
        <div>${moves}${b.kind === 'custom' ? btn('edit:' + i, '编辑', 'lv-paperbtn') + btn('copy:' + i, '复制', 'lv-paperbtn') + btn('remove:' + i, '删除', 'lv-paperbtn') : ''}</div></div>`;
    if (entry.locked) return `<div class="lv-brick-more"><p class="lv-brick-from">主脑人格由作者写定，只能挑，不能改。</p>${sent}<div>${moves}</div></div>`;
    const [field, value] = Object.entries(entry.fields)[0];
    const changed = draft != null && draft !== value.current;
    return `<div class="lv-brick-more">
        <p class="lv-brick-from">${esc(entry.purpose)}${memory ? '<br>' + esc(memory.rule) : ''}${entry.tips ? '<br>' + esc(entry.tips) : ''}</p>
        <textarea class="lv-textarea" data-template="${entry.id}" data-field="${field}" aria-label="${esc(b.title)}的正文" spellcheck="false">${esc(draft ?? value.current)}</textarea>
        <div>${btn('save:' + i, '保存', 'lv-smallprimary')}${changed ? btn('undo:' + i, '放弃改动', 'lv-paperbtn') : ''}${entry.overridden ? btn('restore:' + i, '恢复默认', 'lv-paperbtn') : ''}${btn('template:' + i, '大屏编辑', 'lv-paperbtn')}${moves}</div>
        <details><summary>实际发出去的样子</summary>${sent}</details></div>`;
}

function card(b, i, last, open, section, body) {
    const { title, group, role, enabled, locked, tokens } = b;
    const grip = locked ? `<span class="lv-grip" aria-label="位置锁定">${icon('lock', 17)}</span>`
        : `<span class="lv-grip" data-grip="${i}" title="拖动调整顺序">${handle}</span>`;
    return `<article class="lv-brick" data-tone="${groups[group]}" data-on="${enabled}" ${section ? 'data-first' : ''}>
        ${section ? `<h3>${section}</h3>` : ''}<div class="lv-brick-row">${grip}
        <button type="button" class="lv-brick-title" data-act="expand:${i}" aria-expanded="${open}">
            <b>${esc(title)}</b><small><i></i><span data-role="${role}">${roleNames[role]}</span>${b.edited ? '改过' : enabled && b.empty ? '这轮没有' : ''}</small>
        </button>
        <span class="lv-brick-size" aria-label="${tokens} tokens">${tokens || ''}</span>${toggle(b, i)}</div>
        ${open ? body : ''}</article>`;
}

// 记忆树：这个场景带什么、带多少、从哪来。
function memoryTree(rows, blocks) {
    const used = rows.filter(row => row.rule);
    const tree = [...new Set(used.map(row => row.group))].map(group => `<section class="lv-memory-group" data-tone="${groups['记忆 · ' + group]}"><h3>${group}</h3>
        <ul>${used.filter(row => row.group === group).map(row => {
            const i = blocks.findIndex(b => b.id === row.id), b = blocks[i];
            const off = b && !b.enabled;
            const now = off ? '已关闭' : row.state === 'empty' ? '这轮没有' : row.state === 'packed' ? '随资料带上' : `${row.count > 1 ? row.count + ' 条 · ' : ''}${row.tokens} tokens`;
            return `<li data-state="${off ? 'off' : row.state}"><div><b>${esc(row.title)}</b><p>${esc(row.rule)}</p><small>来自 ${esc(row.from)}</small></div>
                <span>${now}</span>${b ? toggle(b, i) : ''}</li>`;
        }).join('')}</ul></section>`).join('');
    const never = rows.filter(row => !row.rule).map(row => row.title);
    return tree + (never.length ? `<p class="lv-memory-never"><b>这个场景不带</b>${esc(never.join('、'))}</p>` : '');
}

// 手柄独占指针，卡片其他位置仍可滚动。以剩余卡片的中点定位，头尾永远在可插入区外。
function bindDrag(list, move) {
    const win = list.ownerDocument.defaultView;
    let cancel;
    list.onpointerdown = e => {
        const grip = e.target.closest('[data-grip]');
        if (!grip || e.button !== 0 || !e.isPrimary || cancel) return;
        e.preventDefault();
        const from = Number(grip.dataset.grip);
        const rows = [...list.children];
        const row = rows.splice(from, 1)[0];
        const offset = e.clientY - row.getBoundingClientRect().top;
        let y = e.clientY, to = from, line, frame;
        grip.setPointerCapture(e.pointerId);
        row.classList.add('lv-lifted');
        const update = () => {
            const rect = list.getBoundingClientRect();
            const speed = y < rect.top + 32 ? -8 : y > rect.bottom - 32 ? 8 : 0;
            if (speed) list.scrollTop += speed;
            const top = row.getBoundingClientRect().top - Number(row.dataset.shift || 0);
            const shift = y - top - offset;
            row.dataset.shift = shift;
            row.style.transform = `translateY(${shift}px)`;
            to = 1;
            while (to < rows.length - 1) {
                const r = rows[to].getBoundingClientRect();
                if (y < r.top + r.height / 2) break;
                to++;
            }
            line?.classList.remove('lv-insert');
            line = rows[to];
            line.classList.add('lv-insert');
            frame = win.requestAnimationFrame(update);
        };
        cancel = () => {
            win.cancelAnimationFrame(frame);
            line?.classList.remove('lv-insert');
            row.classList.remove('lv-lifted');
            row.style.transform = '';
            delete row.dataset.shift;
            grip.onpointermove = grip.onpointerup = grip.onlostpointercapture = grip.onpointercancel = null;
            cancel = null;
        };
        grip.onpointermove = ev => { if (ev.pointerId === e.pointerId) y = ev.clientY; };
        grip.onpointerup = ev => {
            if (ev.pointerId !== e.pointerId) return;
            y = ev.clientY;
            win.cancelAnimationFrame(frame);
            update();
            cancel();
            if (to !== from) move(from, to);
        };
        grip.onlostpointercapture = grip.onpointercancel = cancel;
        update();
    };
    return { cancel: () => cancel?.(), active: () => !!cancel };
}

function customSheet(ctx, block, save) {
    const title = block ? '编辑自定义词条' : '新增自定义词条';
    const options = ['system', 'user', 'assistant'].map(r => `<option ${block?.role === r ? 'selected' : ''}>${r}</option>`).join('');
    ctx.ui.sheet(`<h2>${title}</h2><form class="lv-formstack" data-form="custom-block">
        <label class="lv-field">标题<input required name="title" placeholder="例如，书店日常" value="${esc(block?.title)}"></label>
        <label class="lv-field">角色<select name="role">${options}</select></label>
        <label class="lv-field">正文<textarea required class="lv-textarea" rows="5" name="text" placeholder="写下要随本轮发送的内容">${esc(block?.text)}</textarea></label>
        <small>支持 {{char}}、{{user}}、{{setvar::名字::内容}} 和 {{getvar::名字}}</small>
        <div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button class="lv-primary">保存词条</button></div></form>`, {
        ariaLabel: title,
        wire: box => wire(box, {}, { submit: e => {
            const { title, role, text } = e.target.elements;
            if (!title.value.trim() || !text.value.trim()) return ctx.ui.toast('请填写标题和正文');
            save({ title: title.value.trim(), role: role.value, text: text.value });
        } }),
    });
}

export function promptLayout(el, ctx) {
    if (ctx.data.getSettings().developerMode !== true) { ctx.ui.navigate('settings/developer'); return; }
    const { ui, data } = ctx;
    let kind = 'dm', view = 'blocks', expanded, contactId, preview, layout, blocks, drag, saving = false;
    const drafts = new Map();
    const current = () => buildLayoutPreview(data, kind, contactId);
    const tokenLabel = b => `${b.tokens} tokens · ${b.title.split('（')[0]}`;
    const find = sel => el.querySelector(sel);
    const paint = (focus, reset = false) => {
        const scroll = reset ? 0 : find('.lv-bricks')?.scrollTop ?? 0;
        drag?.cancel();
        if (!focus?.startsWith('expand:') || !preview) preview = current();
        contactId = preview.contact.id;
        layout = data.getPromptLayout(kind);
        const templates = new Map(data.prompts.modules().flatMap(m => m.templates).map(t => [t.id, t]));
        const results = new Map(preview.blocks.map(b => [b.id, b]));
        blocks = layout.map(b => {
            const info = { ...describeBlock(b, kind), ...b, ...results.get(b.id) };
            if (b.id === 'brain_persona') info.template = data.prompts.persona() || info.template;
            return { ...info, edited: !!templates.get(info.template)?.overridden };
        });
        const memories = memoryFor(kind, preview.blocks);
        const contacts = data.getContacts().filter(c => c.kind !== 'group');
        const who = preview.contact.id === 'example' || !contacts.length ? '' : `<select aria-label="预览联系人" data-contact>${contacts.map(c =>
            `<option value="${esc(c.id)}" ${contactId === c.id ? 'selected' : ''}>${esc(shownName(c))}</option>`).join('')}</select>`;
        const segments = blocks.map((b, i) => b.tokens
            ? `<button type="button" style="flex:${b.tokens}" data-tone="${groups[b.group]}" data-segment="${i}" aria-label="${esc(tokenLabel(b))}"></button>` : '').join('');
        const tabs = [['blocks', '词条'], ['memory', '记忆']].map(([id, name]) => `<button type="button" data-act="view:${id}" aria-pressed="${view === id}">${name}</button>`).join('');
        const scenes = sceneGroups.map(([name, ids]) => `<optgroup label="${name}">${ids.map(id => `<option value="${id}" ${kind === id ? 'selected' : ''}>${SCENES[id]}</option>`).join('')}</optgroup>`).join('');
        const advice = preview.tokenAdvice;
        const hint = advice?.summary ? `<details class="lv-brick-advice"><summary>轻量化建议</summary><p>${esc(advice.summary)}</p>${advice.suggestions.map(s => `<p>${esc(s.text)}</p>`).join('')}</details>` : '';
        const body = (b, i) => {
            const entry = templates.get(b.template);
            return details(b, i, blocks.length - 1, entry, drafts.get(entry?.id), memories.find(row => row.id === b.id));
        };
        el.innerHTML = heading({ title: '提示词', back: ui.backTo?.('settings') ?? 'settings', mode: ctx.theme.mode })
            + `<div class="lv-arrange"><div class="lv-arrange-nav"><select aria-label="场景" data-scene>${scenes}</select>${who}<div>${tabs}</div></div>
                <div class="lv-token-bar" aria-label="各词条用量">${segments}</div>
                <div class="lv-token-caption"><b>约 ${preview.tokens} tokens</b><span aria-live="polite">${preview.example ? '示例资料试拼' : view === 'memory' ? '实线的这一轮会带上' : '从上到下就是发送顺序'}</span></div>
                ${preview.innerVoiceRuleTokens ? '<div class="lv-token-caption">心声规则约 ' + preview.innerVoiceRuleTokens
                    + ' tokens · 预计另生成约 ' + preview.innerVoiceOutputTokens + ' tokens</div>' : ''}${hint}</div>
                <div class="lv-scroll lv-bricks">${view === 'memory' ? memoryTree(memories, blocks) : blocks.map((b, i) => card(b, i, blocks.length - 1, expanded === b.id,
                    b.section && b.section !== blocks.slice(0, i).findLast(x => x.section)?.section ? b.section : '', expanded === b.id ? body(b, i) : '')).join('')}</div>
                <footer class="lv-brick-tools">${view === 'memory' ? btn('sent', '最近发出的请求', 'lv-paperbtn') : btn('add', icon('plus', 16) + ' 新增词条') + btn('reset', '恢复默认顺序')}${btn('preview', '看整份请求', 'lv-smallprimary')}</footer>`;
        const list = find('.lv-bricks');
        list.scrollTop = scroll;
        drag = view === 'blocks' ? bindDrag(list, move) : null;
        const report = e => {
            const b = blocks[e.target.dataset.segment];
            if (b) find('.lv-token-caption span').textContent = tokenLabel(b);
        };
        const bar = find('.lv-token-bar');
        bar.onpointerover = bar.onfocusin = bar.onclick = report;
        if (focus) {
            const target = find(`[data-act="${focus}"]`);
            target?.focus({ preventScroll: true });
            (target?.closest('article') ?? target)?.scrollIntoView({ block: 'nearest' });
        }
    };
    async function save(next, index, focus = 'expand') {
        if (saving) return;
        saving = true;
        try {
            if (next) await data.setPromptLayout(kind, next);
            else await data.resetPromptLayout(kind);
            ui.closeSheet();
            preview = null;
            const id = next?.[index]?.id, at = next ? data.getPromptLayout(kind).findIndex(b => b.id === id) : -1;
            if (at !== index && at >= 0) ui.toast('词条只能在自己那一段里移动');
            if (focus === 'expand') expanded = id;
            paint(next ? focus + ':' + Math.max(at, 0) : '', !next);
        } catch (error) { showError(ctx, error); }
        finally { saving = false; }
    }
    function move(from, to) {
        if (to < 1 || to >= layout.length - 1) return;
        const next = [...layout];
        next.splice(to, 0, ...next.splice(from, 1));
        return save(next, to);
    }
    const add = (i, fields) => {
        const next = [...layout];
        next.splice(i, 0, { ...fields, kind: 'custom', enabled: true, id: makeId('custom') });
        return save(next, i);
    };
    async function writeTemplate(i, text) {
        const { template } = blocks[i];
        const field = Object.keys(data.prompts.modules().flatMap(m => m.templates).find(t => t.id === template).fields)[0];
        saving = true;
        try {
            if (text == null) await data.prompts.reset([template]);
            else await data.prompts.save(template, { [field]: text });
            drafts.delete(template);
            preview = null;
            paint('expand:' + i);
            const warning = text == null ? null : data.prompts.lint(template, { [field]: text })[0];
            ui.toast(text == null ? '已恢复默认' : warning ? '已保存。留意：' + warning.message : '已保存，下一次请求生效');
        } catch (error) { showError(ctx, error); }
        finally { saving = false; }
    }
    function saveTemplate(i) {
        const text = find('[data-template]').value;
        return text.trim() ? writeTemplate(i, text) : ui.toast('正文不能为空。不想发送可以关掉开关。');
    }
    const confirm = (question, action) => ui.sheet(`<h2>${esc(question)}</h2><div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn') + btn('confirm', '确认', 'lv-primary')}</div>`,
        { ariaLabel: question, wire: box => wire(box, { confirm: action }) });
    wire(el, {
        view: id => { view = id; paint('view:' + id, true); },
        save: i => saveTemplate(i), undo: i => { drafts.delete(blocks[i].template); paint('expand:' + i); },
        restore: i => confirm(`「${blocks[i].title}」恢复成默认文字？`, () => { ui.closeSheet(); return writeTemplate(i, null); }),
        expand: i => { expanded = expanded === layout[i].id ? null : layout[i].id; paint('expand:' + i); },
        up: i => move(+i, +i - 1), down: i => move(+i, +i + 1),
        toggle: i => save(layout.map(b => b === layout[i] ? { ...b, enabled: !b.enabled } : b), +i, 'toggle'),
        add: () => customSheet(ctx, null, fields => add(layout.length - 1, fields)),
        edit: i => customSheet(ctx, layout[i], fields => save(layout.map(b => b === layout[i] ? { ...b, ...fields } : b), +i)),
        copy: i => add(+i + 1, { ...layout[i], title: layout[i].title + ' · 副本' }),
        remove: i => confirm(`删除「${layout[i].title}」？`, () => save(layout.filter(b => b !== layout[i]), +i)),
        reset: () => confirm(`「${SCENES[kind]}」恢复默认顺序，并移除自定义词条？`, () => save(null)),
        sent: () => ui.navigate('request-log'),
        preview: () => showPromptPreviewSheet(ctx, preview),
        template: i => openWorkshop(el, ctx, blocks[i].template),
    }, {
        change: e => {
            if (e.target.hasAttribute('data-contact')) { contactId = e.target.value; paint(); }
            if (e.target.hasAttribute('data-scene')) { kind = e.target.value; expanded = null; paint('', true); }
        },
        input: e => { if (e.target.dataset.template) drafts.set(e.target.dataset.template, e.target.value); },
    });
    ui.onRefresh(event => {
        if (saving || el.inert || drag?.active() || el.ownerDocument.activeElement?.dataset?.template) return;
        // 自己保存时已重绘，后到的通知不能再次打断键盘焦点或重新抽样表情。
        if (event === 'storage:saved') return;
        const focused = el.ownerDocument.activeElement;
        const action = el.contains(focused) ? focused.dataset.act : '';
        preview = null;
        paint(action);
    });
    ui.onLeave(() => drag?.cancel());
    paint();
}
