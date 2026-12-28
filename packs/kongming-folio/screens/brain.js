import { avatarBox } from './avatar/box.js';
import { btn, esc, icon, portrait } from '../parts.js';
import { farmerCard, farmerCardHandlers } from './farmer.js';
import { accountRow, openAccount, openClearChat, wallKey } from './chat-tools.js';
import { callMeInput } from './identity.js';
import { openOwn } from './own/box.js';
import { openWorkshop } from './prompt-workshop.js';
import { readAvatarFile, showError, splitTime, wire } from './shared.js';

/** 主脑和果农各一行。点哪位由 data-act 的 brain / brain:farmer 分。 */
export function brainEntry(ctx, filter = '') {
    const { brain } = ctx.data, farmer = brain?.farmer?.get();
    return !brain ? '' : entryRow(ctx, { ...brain.get(), isBrain: true }, filter) + (farmer?.here ? entryRow(ctx, farmer, filter) : '');
}
function entryRow(ctx, p, filter) {
    if (!p.name.toLowerCase().includes(filter.trim().toLowerCase())) return '';
    const last = ctx.ui.brainPreview?.(p.isBrain ? 'brain' : p.id);
    const time = splitTime('', last?.createdAt);
    const line = last?.kind === 'retracted' ? '撤回了一条消息' : last?.text || (last ? '收到一条消息' : '还没有消息');
    return `<button type="button" class="lv-btn lv-brain-entry" data-act="brain${p.isBrain ? '' : ':' + p.id}" ${ctx.isEnabled() ? '' : 'disabled'}>
        ${portrait(p)}<span><b>${esc(p.name)}</b><small>${esc(line)}</small></span>
        <span><time title="${time.date}">${[p.isBrain && '置顶', last && time.clock].filter(Boolean).join(' · ')}</time>${p.unread ? `<i class="lv-count" aria-label="${p.unread} 条未读">${p.unread}</i>` : ''}</span></button>`;
}

/** 空聊天页：取回留言、破墙。wall 是 `data.brain.wall()`，独立版没有酒馆就没有破墙。callMe 为空时先问称呼。 */
export function brainWelcome(v, wall, callMe) {
    const disabled = !v.canSend || v.typing;
    return `<div class="lv-brain-welcome">${portrait(v.contact)}
        <h2>${esc(v.contact.name)}</h2>
        ${v.enabled === false || callMe !== '' ? '' : `<form class="lv-inlineform" data-form="callme"><label>我该怎么称呼你？${callMeInput()}</label><button class="lv-btn lv-paperbtn">告诉 TA</button></form>`}
        ${btn('brain-first', v.typing ? '正在取回…' : '取回 TA 留下的消息', 'lv-primary').replace('<button ', disabled ? '<button disabled ' : '<button ')}
        ${v.enabled === false ? '' : wallKey(wall)}</div>`;
}

const area = {
    personality: ['性格', '比如，慢热，但记得小事'], voice: ['口吻', '比如，说短句，偶尔开玩笑'],
    relation: ['目前的关系', '比如，刚刚开始交往'], knows: ['TA 知道的我', '想让 TA 记住的事'],
};
const switches = {
    later: ['chat', 'TA 会惦记我', '回信时可以多写一条消息，晚些时候再发给你。'],
    feats: ['feats', '知道我刚拿了什么成就', '刚拿到时 TA 可能顺口说一句，说过就不再提。'],
    morning: ['book', '自动写早晨一页', '每天第一次打开「今天的一页」时自动写好，会请求一次模型。'],
    archives: ['layers', '看各段人生的近况', '只读最近六段人生的名字、联系人和小结。'],
};
const amounts = [['less', '简短'], ['normal', '适中'], ['more', '多说一点']];
const tabs = ['形象与人格', '关系与记忆', '系统设置'];
const part = title => `<h3>${title}</h3>`;
const words = (iconName, title, desc) => `<span class="lv-bp-icon">${icon(iconName, 20)}</span><span class="lv-bp-text"><b>${title}</b><small>${desc}</small></span>`;
const banner = (iconName, title, desc) => `<div class="lv-bp-card lv-bp-banner">${words(iconName, title, desc)}</div>`;

export function brainProfile(ctx) {
    const { data, ui } = ctx;
    const brain = data.brain, p = brain.get(), kb = brain.knowledge;
    const personas = brain.personas();
    const face = () => portrait({ ...p, isBrain: true });
    const lockedText = () => ['head_core', 'brain_identity'].map(id => esc(data.getPromptTemplate(id).text)).join('\n\n');
    const online = ctx.theme.prefs.onlineAssets !== false;
    const field = key => `<label>${area[key][0]}<textarea rows="2" name="${key}" placeholder="${area[key][1]}">${esc(p[key])}</textarea></label>`;
    const toggle = key => `<button type="button" class="lv-btn lv-switch" data-act="toggle-brain:${key}" aria-pressed="${!!p[key]}">${words(...switches[key])}<span class="lv-knob" aria-hidden="true"></span></button>`;
    const inBrain = data.context?.get().lifeId === 'brain';
    const ownRow = (key, title) => btn('own:' + key, `<b>${title}</b>${icon('right', 16)}`, 'lv-bp-own');
    const sheet = ui.sheet(`<div class="lv-brain lv-bp">
        <header><div><h2>主脑资料</h2></div>${btn('close', '取消', 'lv-link')}${btn('save-brain', '保存', 'lv-primary')}
        <nav role="tablist" aria-label="主脑资料分页">${tabs.map((name, i) => `<button type="button" class="lv-btn" role="tab" id="lv-bp-tab${i}" aria-controls="lv-bp-panel${i}" data-act="tab:${i}">${name}</button>`).join('')}</nav></header>

        <div role="tabpanel" id="lv-bp-panel0" aria-labelledby="lv-bp-tab0">
        <div class="lv-bp-card lv-bp-id">${btn(data.avatarBox && inBrain ? 'faces' : 'face', `<span data-face>${face()}</span><i>${icon('image', 14)}</i>`, '', '更换头像')}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
        <div><label>名字<span><input name="name" maxlength="40" value="${esc(p.name)}">${icon('edit', 17)}</span></label>
        <p>${btn('face', '更换头像', 'lv-link')}${btn('reset-face', '恢复头像', 'lv-link')}</p></div></div>
        ${data.own && inBrain ? `<div class="lv-bp-card">${ownRow('mood', '状态')}${ownRow('pat', '拍一拍')}</div>` : ''}
        ${part('人格')}
        <details class="lv-bp-card" data-personas><summary>${words('layers', '人格', '选择原作人格，或保留原生')}<em data-persona></em>${icon('right', 16)}</summary>
        <input type="search" data-filter placeholder="搜名字或原作" aria-label="搜人格名字或原作"><div class="lv-brain-choices"></div></details>
        ${part('表达习惯')}${field('personality')}${field('voice')}
        <div class="lv-bp-label" id="lv-bp-amount">回信篇幅</div>
        <div class="lv-bp-seg" role="group" aria-labelledby="lv-bp-amount">${amounts.map(([key, title]) => `<button type="button" class="lv-btn" data-act="amount:${key}" aria-pressed="${key === p.amount}">${title}</button>`).join('')}</div>
        </div>

        <div role="tabpanel" id="lv-bp-panel1" aria-labelledby="lv-bp-tab1" hidden>
        ${banner('chat', '你们的关系', '决定 TA 怎样称呼你，以及了解你的程度。')}
        ${part('关系设定')}${field('relation')}${field('knows')}
        <label>TA 怎么叫我<input name="callMe" maxlength="40" value="${esc(p.callMe)}" placeholder="你的本名或昵称"></label>
        <p class="lv-bp-hint">这个称呼只用于主脑聊天。</p>
        ${part('陪伴方式')}<div class="lv-bp-card">${toggle('later')}${toggle('feats')}${toggle('morning')}</div>
        ${farmerCard(ctx)}
        </div>

        <div role="tabpanel" id="lv-bp-panel2" aria-labelledby="lv-bp-tab2" hidden>
        ${banner('lock', '主脑核心', '管理基础设定、知识来源与聊天记录。')}
        ${part('权限与设定')}<div class="lv-bp-card">${toggle('archives')}
        ${data.getSettings().developerMode === true ? `<details><summary>${words('lock', '底层设定 · 只读', '身份固定为主脑，性格和口吻可以改。')}${icon('right', 16)}</summary>
        <p data-locked-note ${p.lockedEdited ? '' : 'hidden'}>已在提示词后台改过。</p><div class="lv-brain-text" data-locked>${lockedText()}</div>${btn('edit-locked', '去提示词后台改', 'lv-link')}</details>` : ''}</div>
        ${part('知识库')}<div class="lv-bp-card" data-knowledge><div class="lv-bp-row">${words('book', '蓝图知识库', `${esc(kb.status().version)}<br><span data-version></span>`)}
        <button type="button" class="lv-btn lv-bp-line" data-act="check-brain" ${online ? '' : 'disabled'}>${icon('refresh', 15)}检查更新</button></div>
        ${online ? '' : '<p>外链已关闭，仅使用本地知识库。</p>'}<p data-feedback role="status"></p>
        <label class="lv-bp-search">${icon('search', 17)}<input type="search" data-query aria-label="查知识库" placeholder="试着问：怎么加好友？"></label><div data-results aria-live="polite"></div></div>
        ${part('数据管理')}<div class="lv-bp-card">${accountRow(data)}</div>${btn('clear-brain', `${icon('bin', 18)}<span>清空聊天，重新开始</span>${icon('right', 16)}`, 'lv-bp-danger')}
        </div></div>`, { ariaLabel: '主脑资料' });
    if (!sheet) return;
    const find = selector => sheet.querySelector(selector);
    const action = key => find(`[data-act="${key}"]`);
    const status = () => {
        const s = kb.status();
        find('[data-version]').textContent = `${s.count} 条　${s.checkedAt == null ? '尚未检查' : splitTime('', s.checkedAt).date.replace(/ /g, '') + '检查过'}`;
    };
    const choices = () => {
        const q = find('[data-filter]').value.trim().toLowerCase();
        find('[data-persona]').textContent = personas.find(x => x.id === p.persona)?.name || '原生';
        find('.lv-brain-choices').innerHTML = personas.filter(x => (x.name + x.credit).toLowerCase().includes(q))
            .map(x => `<button class="lv-btn" type="button" data-act="choose:${esc(x.id)}" aria-pressed="${p.persona === x.id}">${p.persona === x.id ? '✓ ' : ''}${esc(x.name)}${x.credit ? `<small>原作 ${esc(x.credit)}</small>` : ''}</button>`).join('') || '没有匹配的人格';
    };
    const search = () => {
        const q = find('[data-query]').value.trim();
        find('[data-results]').innerHTML = q ? kb.search(q).map(x => `<details><summary>${esc(x.title)}</summary><div class="lv-brain-text">${esc(x.text)}</div></details>`).join('') || '<p>没有找到，试试换个问法。</p>' : '';
    };
    const setFace = src => { p.avatar = src; find('[data-face]').innerHTML = face(); };
    const showTab = (index, focus) => {
        sheet.querySelectorAll('[role=tab]').forEach((tab, i) => {
            tab.setAttribute('aria-selected', String(i === index));
            tab.tabIndex = i === index ? 0 : -1;
            if (i === index && focus) tab.focus();
        });
        sheet.querySelectorAll('[role=tabpanel]').forEach((panel, i) => { panel.hidden = i !== index; });
        sheet.scrollTop = 0;
    };
    status();
    choices();
    showTab(0);
    find('[role=tablist]').onkeydown = e => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        showTab((+e.target.id.slice(-1) + step + tabs.length) % tabs.length, true);
    };
    wire(sheet, {
        ...farmerCardHandlers(ctx, sheet),
        faces: () => avatarBox(ctx, 'brain', sheet, setFace),
        own: key => openOwn(ctx, 'brain', key, { parent: sheet }),
        face: () => find('[type=file]').click(),
        'reset-face': () => setFace(''),
        tab: i => showTab(+i),
        amount: (key, b) => {
            p.amount = key;
            for (const item of b.parentElement.children) item.setAttribute('aria-pressed', String(item === b));
        },
        // 后台盖在资料页上面，关掉后回到原处，没保存的字还在
        'edit-locked': () => openWorkshop(sheet, ctx, 'brain_identity', { inside: '主脑资料', onClose: () => {
            find('[data-locked]').innerHTML = lockedText();
            find('[data-locked-note]').hidden = !brain.get().lockedEdited;
        } }),
        choose: id => {
            p.persona = id;
            choices();
            const fold = find('[data-personas]');
            fold.open = false;
            fold.querySelector('summary').focus();
        },
        'toggle-brain': (_, b) => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')),
        'save-brain': async (_, b) => {
            const name = find('[name=name]');
            if (!name.value.trim()) { showTab(0); name.focus(); return ui.toast('请写下名字'); }
            const patch = { name: name.value.trim(), avatar: p.avatar, persona: p.persona, amount: p.amount, callMe: find('[name=callMe]').value };
            for (const k of Object.keys(area)) patch[k] = find(`[name="${k}"]`).value;
            for (const k of Object.keys(switches)) patch[k] = action('toggle-brain:' + k).getAttribute('aria-pressed') === 'true';
            b.disabled = true;
            try { await brain.update(patch); if (sheet.isConnected) { ui.closeSheet(); ui.toast('主脑资料已保存'); } }
            catch (e) { showError(ctx, e); b.disabled = false; }
        },
        'check-brain': async (_, b) => {
            const note = find('[data-feedback]'), before = kb.status().version;
            b.disabled = true;
            note.textContent = '正在检查…';
            try {
                const s = await kb.update();
                note.textContent = s.version !== before ? '已更新到 ' + s.version : s.fetched ? '已经是最新的了' : '没取到新版，继续用手机里现有的';
                status();
                search();
            } catch { note.textContent = '没取到新版，继续用手机里现有的'; }
            finally { b.disabled = false; }
        },
        'clear-brain': () => openClearChat(ctx, 'brain'),
        account: () => openAccount(ctx),
    }, {
        input: e => {
            if (e.target.matches('[data-filter]')) choices();
            if (e.target.matches('[data-query]')) search();
        },
        change: async e => {
            if (!e.target.files?.length) return;
            action('save-brain').disabled = true;
            try { setFace(await readAvatarFile(e.target.files[0])); }
            catch (err) { showError(ctx, err); }
            finally { e.target.value = ''; action('save-brain').disabled = false; }
        },
    });
}
