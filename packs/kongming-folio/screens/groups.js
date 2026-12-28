// 空明手札 · 群聊：成员拼成的头像、发起群聊、群资料（改名、加人减人、解散）。同层和人生共用；同层的群跟着楼层回退，没有解散。
import { shownName } from '../../../src/apps/kit.js';
import { btn, esc, icon, portrait } from '../parts.js';
import { floorTarget, sameTarget } from './nickname.js';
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
export function groupForm(ctx, { title, people, picked, name = '', askName = true, required = false, quietChoice = false, ok, back, submit }) {
    ctx.ui.sheet(`<form class="lv-richform"><h2>${title}</h2>
        ${askName ? `<label class="lv-field">群名<input name="name" maxlength="24" autocomplete="off" value="${esc(name)}" ${required ? 'required' : ''} placeholder="${required ? '' : '不写就用大家的名字'}"></label>` : ''}
        ${quietChoice ? '<label class="lv-field">我不进群<input type="checkbox" name="quiet"></label>' : ''}
        ${memberRows(ctx.data, [...people].sort((a, b) => Number(!!picked?.has(b.id)) - Number(!!picked?.has(a.id))), picked)}
        <div class="lv-sheetactions">${back ? btn('back', '取消', 'lv-paperbtn') : btn('close', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">${ok}</button></div></form>`, {
        ariaLabel: title, wire: (sheet, close) => {
            const button = sheet.querySelector('[type=submit]');
            const ids = () => [...sheet.querySelectorAll('[name=member]')].filter(box => box.checked).map(box => box.value);
            const sync = () => { button.disabled = ids().length < 2; };
            wire(sheet, { ...(back && { back }) }, { change: sync, submit: async () => {
                if (button.disabled) return;
                button.disabled = true;
                try { await submit(sheet.querySelector('[name=name]')?.value ?? '', ids(), close, !sheet.querySelector('[name=quiet]')?.checked); }
                catch (error) { showError(ctx, error); button.disabled = false; }
            } });
            sync();
        },
    });
}

/** 现在能不能建群、改群：能就给出怎么写，不能（回看、生成中、只读、关着、没开人生）就是 null。 */
export function groupDesk(ctx) {
    const { data } = ctx;
    if (!data.isEnabled()) return null;
    if (data.context?.get?.().type === 'life') return data.groups?.available() ? { life: true, people: data.groups.options(),
        create: args => data.groups.create(args), update: (id, args) => data.groups.update(id, args) } : null;
    const floor = data.floor?.status?.(), target = floorTarget(floor);
    if (!sameTarget(target, floor)) return null;
    const check = again => { if (!sameTarget(target, data.floor.status())) { ctx.ui.closeSheet(); throw Error('楼层或候选已变化，请重新' + again); } };
    return { life: false, people: data.floor.groupOptions(),
        create: async args => { check('发起群聊'); return data.floor.createGroup(args); },
        update: async (id, args) => { check('打开群资料'); return data.floor.updateGroup(id, { ...args, expectedFloor: target }); } };
}

/** withId：从和谁的聊天里拉群，默认勾上这位。 */
export function openCreateGroup(ctx, { withId } = {}) {
    const { ui } = ctx, desk = groupDesk(ctx);
    if (!desk) return ui.toast('现在只能看，不能建群');
    if (desk.people.length < 2) return ui.toast('通讯录里再加一位，就能拉群了');
    groupForm(ctx, { title: '发起群聊', people: desk.people, picked: new Set([withId]), required: !desk.life, quietChoice: true, ok: '建群', submit: async (name, memberIds, close, withUser) => {
        const group = await desk.create({ name, memberIds, withUser });
        close();
        ui.navigate(group.withUser === false ? `eavesdrop/${group.id}` : `chat/${group.id}`);
    } });
}

/** 加人减人。done 在保存后调用，back 在取消时调用。 */
export function openGroupMembers(ctx, id, { done, back }) {
    const desk = groupDesk(ctx), group = ctx.data.getContact(id);
    if (!desk || !group) return ctx.ui.toast('现在只能看，不能改');
    const known = new Set(desk.people.map(p => p.id));
    const inside = group.participantIds.map(key => ctx.data.getContact(key)).filter(c => c && !known.has(c.id));
    groupForm(ctx, { title: '谁在群里', people: [...desk.people, ...inside], picked: new Set(group.participantIds), askName: false, ok: '保存', back,
        submit: async (_, memberIds) => { await desk.update(id, { memberIds }); done(); } });
}

export async function watchGroup(ctx, id) {
    try { await ctx.data.groups.nudge(id); } catch (error) { showError(ctx, error); }
}

export function openGroupInfo(ctx, id, { openMember, onChange = () => {} }) {
    const { data, ui } = ctx;
    const group = data.getContact(id), desk = groupDesk(ctx);
    if (!group) return;
    if (!desk) return ui.toast('现在只能看，不能改');
    const again = () => { onChange(); openGroupInfo(ctx, id, { openMember, onChange }); };
    const members = group.participantIds.map(key => data.getContact(key)).filter(Boolean);
    ui.sheet(`<div class="lv-groupinfo"><h2>${esc(group.name)}</h2>${desk.life ? '<p class="lv-note">群里的话，成员私下聊天时也记得；私聊仍按人物知情范围使用。</p>' : ''}
        <div class="lv-groupmembers">${members.map(m => btn('member:' + m.id, `${portrait(m, '', data.getContactAvatar?.(m.id) ?? '')}<span>${esc(shownName(m))}</span>`, '', `${shownName(m)}的资料`)).join('')}${btn('members', `<i>${icon('add', 20)}</i><span>加减人</span>`, '', '加人或移出群')}</div>
        ${desk.life ? `<div class="lv-morelist">${btn('rename', '改群名', 'lv-paperbtn')}${group.withUser === false ? btn('summarize','整理群聊小结（另发请求）','lv-paperbtn') : ''}${btn('dissolve', '解散群聊', 'lv-paperbtn')}</div>${btn('close', '完成', 'lv-primary')}`
        : `<div class="lv-sheetactions">${btn('rename', '改群名', 'lv-paperbtn')}${btn('close', '完成', 'lv-primary')}</div>`}</div>`, {
        ariaLabel: '群资料', wire: sheet => wire(sheet, {
            member: key => openMember(key),
            members: () => openGroupMembers(ctx, id, { done: again, back: again }),
            summarize: async () => {
                if (!desk.life || group.withUser !== false) return;
                try {
                    const lifeId = data.context.get().lifeId;
                    const result = await data.summarizeNow(id,{force:true,current:()=>data.context.get().lifeId===lifeId});
                    ui.toast(result.summarized ? '群聊小结已整理' : '暂时没有新的小结');
                } catch(error) { showError(ctx,error); }
            },
            rename: () => ui.sheet(`<form class="lv-richform"><h2>改群名</h2><label class="lv-field">群名<input name="name" maxlength="24" required value="${esc(group.name)}"></label>
                <div class="lv-sheetactions">${btn('back', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">保存</button></div></form>`, {
                ariaLabel: '改群名', wire: box => wire(box, { back: again }, { submit: async e => {
                    try { await desk.update(id, { name: e.target.elements.name.value }); again(); } catch (error) { showError(ctx, error); }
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
