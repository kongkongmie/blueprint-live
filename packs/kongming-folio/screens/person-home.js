import { btn, esc, portrait } from '../parts.js';
import { showError, wire } from './shared.js';
import { experienceSection, openExperience } from './experiences.js';

export function personFace(c, avatar, cls = '') {
    return btn('person:' + c.id, portrait(c, '', avatar), cls, (c.remark || c.name) + '的个人主页');
}

export function personLabel(c, people) {
    const name = c.remark ? c.remark + '（' + c.name + '）' : c.name;
    const twins = people.filter(p => p.name === c.name && (p.remark || '') === (c.remark || ''));
    if (twins.length < 2) return name;
    let length = 6;
    while (length < c.id.length && twins.some(p => p.id !== c.id && p.id.slice(-length) === c.id.slice(-length))) length++;
    return name + ' · ' + c.id.slice(-length);
}

// 每个发言者只取一次头像。同名成员的纸印由版式按 data-identity 加编号。
export function groupSpeakers(data, participantIds) {
    const members = data.getContacts().filter(c => participantIds.includes(c.id) && c.kind !== 'group');
    const faces = new Map();
    return msg => {
        if (!faces.has(msg.from)) {
            const member = members.find(c => c.id === msg.from);
            const label = member ? personLabel(member, members) : msg.speaker || '群成员';
            const face = member ? personFace(member, data.getContactAvatar?.(member.id))
                : portrait({ id: msg.from, name: label });
            faces.set(msg.from, { label, face });
        }
        return faces.get(msg.from);
    };
}

export function floorTarget(floor) {
    if (!floor?.gated) return undefined;
    const { chatId, floorIndex, swipeId } = floor;
    return { chatId, floorIndex, swipeId };
}

export function sameTarget(target, floor) {
    return target && floor?.gated && !floor.historical && !floor.readOnly && !floor.generating
        && target.chatId === floor.chatId && target.floorIndex === floor.floorIndex && target.swipeId === floor.swipeId;
}

function correctionHTML(item) {
    const options = item.identityChoices.filter(c => c.id !== item.boundContactId);
    if (!options.length) return '<p class="lv-note">本楼没有其他可更正的联系人。</p>';
    return `<section class="lv-importitem"><label class="lv-field">更正正文身份 · ${esc(item.senderName)}
        <select aria-label="更正正文身份"><option value="" selected disabled>请选择正确的联系人</option>
        ${options.map(c => `<option value="${esc(c.id)}">${esc(personLabel(c, item.identityChoices))}</option>`).join('')}</select>
        </label>${btn('rebind:' + item.id, '确认更正', 'lv-paperbtn')}</section>`;
}

// 正文里新出现的名字：说清楚 TA 是谁，或把并错的拆开。
function identityHTML(who, editable) {
    if (!who) return '';
    const rows = [];
    if (who.altOf) rows.push(`<p>这是${esc(who.altOf)}的小号，两边分开聊。</p>${editable ? btn('identity:self', '不是小号', 'lv-paperbtn') : ''}`);
    else if (who.claimable && editable && who.choices.length) rows.push(`<label class="lv-field">TA 其实是谁
        <select aria-label="TA 其实是谁"><option value="" selected disabled>认出来了再选</option>
        ${who.choices.map(c => `<option value="${esc(c.id)}">${esc(personLabel(c, who.choices))}</option>`).join('')}</select></label>
        <div class="lv-sheetactions">${btn('identity:alt', '是小号，分开聊', 'lv-paperbtn')}${btn('identity:nick', '同一个号，并过去', 'lv-paperbtn')}</div>`);
    who.merged.forEach((name, i) => rows.push(`<p>正文里的「${esc(name)}」也算 TA。</p>${editable ? btn('split:' + i, '拆开单独聊', 'lv-paperbtn') : ''}`));
    return rows.length ? `<section class="lv-importitem lv-whois" data-identity-card>${rows.join('')}</section>` : '';
}

export function openPersonHome(ctx, id) {
    const { data, ui } = ctx;
    const c = data.getContact(id);
    if (!c || c.kind === 'group') return;
    const floor = data.floor.status();
    const expectedFloor = floorTarget(floor);
    const editable = sameTarget(expectedFloor, floor);
    const bound = editable ? (data.getPendingStoryImports?.({ includeBound: true }) ?? [])
        .filter(p => p.status === 'bound' && p.boundContactId === id && p.identityChoices) : [];
    const title = esc(c.name);
    const note = esc(c.remark || '');
    const aliases = (c.aliases || []).filter(a => a && a !== c.remark && a !== c.name);
    const experiences = data.experiences?.list(id) ?? [];
    const who = data.getStoryIdentity?.(id);
    ui.sheet(`<h2>个人主页</h2><div class="lv-appitem">${portrait(c, '', data.getContactAvatar?.(id))}
        <div><b>${title}</b><small>签名 · ${esc(c.signature || '还没有签名')}</small></div></div>
        ${aliases.length ? '<p class="lv-note">别名 · ' + esc(aliases.join('、')) + '</p>' : ''}
        ${editable ? `<form><label class="lv-field">备注（正文别名）<input name="remark" maxlength="24" value="${note}" placeholder="${title}"></label>
        <label class="lv-field">个性签名<input name="signature" maxlength="80" value="${esc(c.signature)}" placeholder="还没有签名"></label>
        <button type="submit" class="lv-btn lv-paperbtn">保存备注与签名</button></form>` : `<p>备注 · ${note || '未设置'}</p>`}
        ${identityHTML(who, editable)}
        ${who?.claimable ? '' : bound.map(correctionHTML).join('')}
        ${experienceSection(experiences)}
        <details><summary class="lv-invitations">朋友圈</summary><div data-person-posts></div></details>
        <div class="lv-sheetactions">${btn('close', '完成', 'lv-primary')}</div>`, {
        ariaLabel: c.name + '的个人主页',
        wire: (sheet, close) => {
            const canSave = () => {
                if (editable && sameTarget(expectedFloor, data.floor.status())) return true;
                close();
                ui.toast('楼层或候选已变化，请重新打开个人主页');
                return false;
            };
            sheet.querySelector('details').ontoggle = e => {
                if (!e.target.open) return;
                const posts = data.feed?.list('moments').filter(p => p.author.contactId === id
                    && (p.visibleTo == null || p.visibleTo === 'all' || (Array.isArray(p.visibleTo) && p.visibleTo.includes('me')))) ?? [];
                sheet.querySelector('[data-person-posts]').innerHTML = posts.map(p =>
                    `<p>${esc([p.text, ...(p.images || []).map(i => i.desc || '图片')].filter(Boolean).join(' · '))}</p>`
                ).join('') || '<p class="lv-note">暂无可见动态</p>';
            };
            const claim = async (name, choice, done) => {
                if (!canSave()) return;
                try {
                    await data.setStoryIdentity(name, choice);
                    close();
                    ui.refresh();
                    ui.toast(done);
                } catch (error) { showError({ data, ui }, error); }
            };
            wire(sheet, {
                identity: (as, button) => {
                    if (as === 'self') return claim(who.name, { as }, '已改回单独的联系人');
                    const of = button.closest('section').querySelector('select').value;
                    const real = who.choices.find(o => o.id === of);
                    if (!real) return ui.toast('先选好 TA 是谁');
                    return claim(who.name, { as, of }, as === 'nick' ? `已并到${real.remark || real.name}` : `记下了，是${real.remark || real.name}的小号`);
                },
                split: i => claim(who.merged[Number(i)], { as: 'self' }, '已拆开，从这一楼起分开聊'),
                experience: key => openExperience(ctx, experiences[Number(key)], { back: () => openPersonHome(ctx, id), backLabel: '返回主页' }),
                rebind: async (key, button) => {
                    if (!canSave()) return;
                    const item = bound.find(p => p.id === key);
                    const contactId = button.closest('section').querySelector('select').value;
                    if (contactId === id || !item?.identityChoices.some(c => c.id === contactId)) return ui.toast('请先选择正确的联系人');
                    try {
                        await data.confirmStoryImport(key, { contactId, replaceContactId: id, expectedFloor });
                        close();
                        ui.refresh();
                        ui.toast('已更正本楼的正文人物身份');
                    } catch (error) { showError({ data, ui }, error); }
                },
            }, { submit: async e => {
                if (!canSave()) return;
                try {
                    const { remark, signature } = e.target.elements;
                    await data.updateContactNote(id, { remark: remark.value.trim(), signature: signature.value.trim(), expectedFloor });
                    close();
                    ui.refresh();
                } catch (error) { showError({ data, ui }, error); }
            } });
        },
    });
}
