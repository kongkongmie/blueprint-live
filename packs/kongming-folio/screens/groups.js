// 空明手札 · 群聊：成员拼成的头像、发起群聊、群资料（改名、加人减人、解散）。人生里用；正文同层的建群也借这里的样子。
import { shownName } from '../../../src/apps/kit.js';
import { btn, esc, icon, portrait } from '../parts.js';
import { personLabel } from './person-home.js';
import { showError, wire } from './shared.js';


/** 头像：群是成员拼起来的一枚圆，别的联系人照旧。 */
export function faceOf(data, c) {
    if (c.kind !== 'group') return portrait(c, '', data.getContactAvatar?.(c.id) ?? '');
    const members = (c.participantIds ?? []).map(id => data.getContact(id)).filter(Boolean).slice(0, 4);
    return `<span class="lv-portrait lv-groupface" data-n="${members.length}" aria-hidden="true">${members.map(m => portrait(m, '', data.getContactAvatar?.(m.id) ?? '')).join('') || icon('group', 20)}</span>`;
}

const memberRows = (data, people, picked = new Set()) => `<div class="lv-pickpeople">${people.map(p => `<label>
    ${portrait(data.getContact(p.id) ?? p, '', data.getContactAvatar?.(p.id) ?? '')}<span>${esc(personLabel(p, people))}</span>
    <input type="checkbox" name="member" value="${esc(p.id)}" ${picked.has(p.id) ? 'checked' : ''}></label>`).join('')}</div>`;

/** 勾人 + 群名的表单。submit(name, ids) 成功后自己收尾。 */
export function groupForm(ctx, { title, people, picked, name = '', askName = true, required = false, ok, back, submit }) {
    ctx.ui.sheet(`<form class="lv-richform"><h2>${title}</h2>
        ${askName ? `<label class="lv-field">群名<input name="name" maxlength="24" autocomplete="off" value="${esc(name)}" ${required ? 'required' : ''} placeholder="${required ? '' : '不写就用大家的名字'}"></label>` : ''}
        ${memberRows(ctx.data, people, picked)}
        <div class="lv-sheetactions">${back ? btn('back', '取消', 'lv-paperbtn') : btn('close', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">${ok}</button></div></form>`, {
        ariaLabel: title, wire: (sheet, close) => {
            const button = sheet.querySelector('[type=submit]');
            const ids = () => [...sheet.querySelectorAll('[name=member]')].filter(box => box.checked).map(box => box.value);
            const sync = () => { button.disabled = ids().length < 2; };
            wire(sheet, { ...(back && { back }) }, { change: sync, submit: async () => {
                if (button.disabled) return;
                button.disabled = true;
                try { await submit(sheet.querySelector('[name=name]')?.value ?? '', ids(), close); }
                catch (error) { showError(ctx, error); button.disabled = false; }
            } });
            sync();
        },
    });
}

export function openCreateGroup(ctx) {
    const { data, ui } = ctx;
    groupForm(ctx, { title: '发起群聊', people: data.groups.options(), ok: '建群', submit: async (name, memberIds, close) => {
        const group = await data.groups.create({ name, memberIds });
        close();
        ui.navigate(`chat/${group.id}`);
    } });
}

export async function watchGroup(ctx, id) {
    try { await ctx.data.groups.nudge(id); } catch (error) { showError(ctx, error); }
}

export function openGroupInfo(ctx, id, { openMember, onChange = () => {} }) {
    const { data, ui } = ctx;
    const group = data.getContact(id);
    if (!group) return;
    const again = () => { onChange(); openGroupInfo(ctx, id, { openMember, onChange }); };
    const members = group.participantIds.map(key => data.getContact(key)).filter(Boolean);
    ui.sheet(`<div class="lv-groupinfo"><h2>${esc(group.name)}</h2><p class="lv-note">群里的话，成员私下聊天时也记得；你们私聊的内容不会带进群。</p>
        <div class="lv-groupmembers">${members.map(m => btn('member:' + m.id, `${portrait(m, '', data.getContactAvatar?.(m.id) ?? '')}<span>${esc(shownName(m))}</span>`, '', `${shownName(m)}的资料`)).join('')}${btn('members', `<i>${icon('add', 20)}</i><span>加减人</span>`, '', '加人或移出群')}</div>
        <div class="lv-morelist">${btn('rename', '改群名', 'lv-paperbtn')}${btn('dissolve', '解散群聊', 'lv-paperbtn')}</div>${btn('close', '完成', 'lv-primary')}</div>`, {
        ariaLabel: '群资料', wire: sheet => wire(sheet, {
            member: key => openMember(key),
            members: () => groupForm(ctx, { title: '谁在群里', people: data.groups.options(), picked: new Set(group.participantIds), askName: false, ok: '保存', back: again,
                submit: async (_, memberIds) => { await data.groups.update(id, { memberIds }); again(); } }),
            rename: () => ui.sheet(`<form class="lv-richform"><h2>改群名</h2><label class="lv-field">群名<input name="name" maxlength="24" required value="${esc(group.name)}"></label>
                <div class="lv-sheetactions">${btn('back', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">保存</button></div></form>`, {
                ariaLabel: '改群名', wire: box => wire(box, { back: again }, { submit: async e => {
                    try { await data.groups.update(id, { name: e.target.elements.name.value }); again(); } catch (error) { showError(ctx, error); }
                } }),
            }),
            dissolve: () => ui.sheet(`<h2>解散「${esc(group.name)}」？</h2><p class="lv-note">群里的聊天、约定和记下的事会一起删掉，无法恢复。成员还在通讯录里。</p>
                <div class="lv-sheetactions">${btn('back', '留着', 'lv-paperbtn')}${btn('dissolve-go', '解散', 'lv-primary lv-life-danger')}</div>`, {
                ariaLabel: '解散群聊', wire: box => wire(box, { back: again, 'dissolve-go': async () => {
                    try { await data.groups.remove(id, { confirm: true }); ui.closeSheet(); ui.navigate('list'); ui.toast('群已解散'); } catch (error) { showError(ctx, error); }
                } }),
            }),
        }),
    });
}
