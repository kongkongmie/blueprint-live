import { avatarBox } from './avatar/box.js';
// 同名同人设共用一张纸，操作仍指向各自的存档。
import { shownName } from '../../../src/apps/kit.js';
import { btn, esc, heading, portrait } from '../parts.js';
import { callMeInput, identityRow, openIdentity, saveCallMe } from './identity.js';
import { openOwn } from './own/box.js';
import { longText } from './long-text.js';
import { openMine, wearOn } from './looks/index.js';
import { chip, showError, sub, wire } from './shared.js';

export function identityGroups(items) {
    const groups = new Map();
    items.forEach((item, index) => {
        const key = JSON.stringify([item.name, item.persona]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(index);
    });
    return [...groups.values()];
}

export function myInfo(el, ctx) {
    const { data, ui } = ctx;
    const current = data.getIdentity();
    const profile = data.getPersona();
    const lifeId = data.context.get().lifeId;
    const items = data.listIdentities({ all: true });
    const here = items.find(i => i.from === 'life' && i.id === lifeId);
    const label = here ? '人生 · ' + here.label : '剧情手机 · 跟随酒馆人设';
    const contacts = data.getContacts().filter(c => !c.isBrain && c.kind !== 'group' && data.getPhoneState().threads[c.id]?.kind !== 'group');
    const action = (act, text) => btn(act, text, 'lv-paperbtn');
    const source = index => {
        const item = items[index];
        const local = item === here;
        const tag = item.from === 'tavern' ? '酒馆人设 · 只读' : item.from === 'life' ? '人生 · ' + item.label : item.label;
        return `<div class="lv-info-actions">${chip(tag + (local ? ' · 当前' : ''))}
            ${item.from === 'tavern' ? '' : action('edit:' + index, '编辑')}
            ${item.from === 'spare' ? action('remove:' + index, '删除') : ''}</div>`;
    };
    const card = group => {
        const item = group.map(i => items[i]).find(i => i === here) ?? items[group[0]];
        const includesCurrent = group.some(i => items[i] === here);
        const variants = group.filter((i, n) => items[i].name && group.findIndex(j => items[j].avatar === items[i].avatar) === n);
        return `<section class="lv-journal-paper"${includesCurrent ? ' data-current="true"' : ''}>
            <div class="lv-info-face">${portrait('me', '', item.avatar)}<b>${esc(item.name || '还没有名字')}</b></div>
            ${longText(item.persona)}
            ${group.map(source).join('')}
            ${here ? variants.filter(i => items[i].avatar !== here.avatar || !includesCurrent).map(i =>
                action('apply:' + i, '用在这段人生' + (variants.length > 1 ? ' · ' + esc(items[i].label) : ''))).join('') : ''}
        </section>`;
    };
    const override = contacts.length ? `<details class="lv-me-choices">
        <summary>为某位联系人单独设置人设</summary>
        <label class="lv-field">对谁<select name="contact">${contacts.map((c, i) => `<option value="${i}">${esc(shownName(c))}</option>`).join('')}</select></label>
        <textarea name="override" class="lv-textarea" rows="4" aria-label="只对这个人用的人设" placeholder="留空就用当前身份"></textarea>
        ${action('override', '保存人设')}</details>` : '';
    el.innerHTML = heading({ title: '我的信息', backAction: 'back', mode: ctx.theme.mode })
        + `<div class="lv-folio lv-scroll lv-my-info">
        <section class="lv-info-current"><header><strong>当前身份</strong><span>${esc(label)}</span></header>${identityRow({ ...current, persona: current.persona || profile.fallback })}
        ${data.avatarBox ? action('faces', '换头像 · 头像盒') : ''}${action('dress', '气泡和头像框')}
        ${here ? '' : '<p class="lv-note">要换名字，请到酒馆切换人设。</p>'}
        <label class="lv-journal-check"><input type="checkbox" name="enabled" ${profile.enabled ? 'checked' : ''}>将人设写进提示词</label><small>仅供叙述者参考，角色不会自动知道。</small></section>
        ${override}
        ${btn('call', '<span>主脑怎么叫我</span><b>' + esc(data.brain.get().callMe || '设置称呼') + '</b>', 'lv-info-call')}
        ${btn('net', '<span>网名</span><b>' + esc(current.netName || '起个网名') + '</b>', 'lv-info-call')}
        ${btn('own:pat', '<span>拍一拍</span><b>' + esc(data.own.inspect('me').pat.text.replaceAll('｜', ' / ') || '写后缀') + '</b>', 'lv-info-call')}
        <div class="lv-info-actions">${sub('身份列表')}${action('new', '新建备用身份')}</div>
        ${identityGroups(items).map(card).join('')}</div>`;
    wearOn(el, ctx);
    const field = name => el.querySelector('[name="' + name + '"]');
    const drafts = new Map();
    const contact = () => contacts[Number(field('contact').value)].id;
    const load = () => { field('override').value = drafts.get(contact()) ?? data.getPersona(contact()).override; };
    if (contacts.length) load();
    // 主脑来信等后台刷新不应冲掉正在改的说法。
    ui.onRefresh(() => {});
    const run = async (fn, done = ui.refresh) => {
        try { await fn(); done(); }
        catch (error) { showError(ctx, error); }
    };
    const edit = item => openIdentity(ctx, { draft: item, target: item, onSaved: ui.refresh });
    function confirm(title, body, text, save) {
        ui.sheet(`<h2>${esc(title)}</h2>${body}<div class="lv-sheetactions">${btn('close', '取消')}${btn('save', text, 'lv-primary')}</div>`, {
            ariaLabel: title, wire: (sheet, close) => wire(sheet, {
                save: () => run(() => save(sheet), () => { close(); ui.refresh(); }),
            }),
        });
    }
    wire(el, {
        back: () => ui.back(),
        own: key => openOwn(ctx, 'me', key, { onDone: ui.refresh }),
        faces: () => avatarBox(ctx, 'me', null, ui.refresh),
        dress: () => openMine(ctx),
        identity: () => openIdentity(ctx, { onSaved: ui.refresh }),
        new: () => edit({ from: 'spare', label: '备用身份', name: '' }),
        edit: i => items[i] === here ? openIdentity(ctx, { onSaved: ui.refresh }) : edit(items[i]),
        remove: i => confirm('删除备用身份「' + items[i].name + '」？', '<p>已经使用它的人生不受影响。</p>', '删除',
            () => data.removeSpareIdentity(items[i].id, { confirm: true })),
        apply: i => confirm('换成「' + items[i].name + '」？', '<p>将替换这段人生里的名字、头像和人设。</p>', '换上',
            () => data.setIdentity(items[i])),
        call: () => confirm('主脑怎么叫我', `<label class="lv-field">本人称呼${callMeInput(data.brain.get().callMe)}</label>`, '保存',
            sheet => saveCallMe(data, sheet.querySelector('[name="callMe"]').value)),
        net: () => confirm('网名', `<label class="lv-field">我的网名<input name="net" maxlength="16" value="${esc(current.netName)}" placeholder="空着就用本名"></label>`, '保存',
            sheet => data.setIdentity({ netName: sheet.querySelector('[name="net"]').value })),
        override: () => run(() => data.setPersona({ overrides: { [contact()]: field('override').value } }), () => ui.toast('已保存')),
    }, {
        input: e => { if (e.target.name === 'override') drafts.set(contact(), e.target.value); },
        change: async e => {
            if (e.target.name === 'contact') load();
            if (e.target.name !== 'enabled') return;
            try { await data.setPersona({ enabled: e.target.checked }); }
            catch (error) { e.target.checked = data.getPersona().enabled; showError(ctx, error); }
        },
    });
}
