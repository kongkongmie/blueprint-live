import { avatarBox } from './avatar/box.js';
// 空明手札 · 我的身份：名字、头像、人设，以及从酒馆人设 / 别的人生里挑一个现成的。
// 人生里可以改全部；剧情里的手机名字跟随酒馆。开局页还没有人生，用 draft 模式先存着。
import { shownName } from '../../../src/apps/kit.js';
import { btn, esc, icon, portrait } from '../parts.js';
import { longText } from './long-text.js';
import { showError, wire } from './shared.js';

const drafts = new WeakMap(); // 开局前先定好的身份
/** 开局页改过身份才交给内核；没改过由内核取酒馆当前人设（剧情开局取那段聊天里的我）。 */
export const draftIdentity = data => drafts.get(data);
export const setDraftIdentity = (data, who) => drafts.set(data, who);
export const clearDraftIdentity = data => drafts.delete(data);

const face = (who, cls = '') => portrait('me', cls, who.avatar || '');
const snippet = text => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);

/** 一行「我」：开局页、通讯录和设置共用。 */
export function identityRow(who, { act = 'identity', note = '' } = {}) {
    return btn(act, `${face(who)}<span><b>${esc(who.name || '还没有名字')}</b><small>${esc(note || snippet(who.persona) || '写几句你是谁')}</small></span>${icon('right', 15)}`, 'lv-me-row', '我的身份');
}

/** 问用户本人怎么称呼：开局页、开机向导和主脑空聊天页共用，存进主脑资料的「TA 怎么叫我」。 */
export const callMeInput = (value = '') => `<input name="callMe" maxlength="40" autocomplete="nickname" aria-label="你的真名或昵称" value="${esc(value)}" placeholder="真名或昵称">`;
export async function saveCallMe(data, value) {
    const name = String(value ?? '').trim();
    if (data.brain && name !== data.brain.get().callMe) await data.brain.update({ callMe: name });
}

export function openIdentity(ctx, { draft = null, target, onSaved } = {}) {
    const { data, ui } = ctx;
    const now = draft ?? data.getIdentity();
    const editable = !!draft || now.editable;
    const profile = draft ? null : data.getPersona();
    const contacts = draft ? [] : data.getContacts().filter(c => !c.isBrain && data.getPhoneState().threads[c.id]?.kind !== 'group');
    const choices = editable && !target ? data.listIdentities() : [];
    const overrides = Object.create(null);
    let avatar = (draft ? now.avatar : now.customAvatar) || '';
    let working = false;
    const shown = () => avatar || now.defaultAvatar || '';

    ui.sheet(`<header class="lv-journal-head"><div><small>${target ? esc(target.label) : editable ? '这段人生里' : '剧情里的手机'}</small><h2>我的身份</h2></div></header>
        <div class="lv-me-id"><label class="lv-btn lv-me-face" title="更换头像"><span data-face>${face({ avatar: shown() })}</span><small>换头像</small><input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="更换头像" class="lv-filepick"></label>
        ${editable ? `<label class="lv-field">名字<input name="name" maxlength="40" value="${esc(now.name)}" placeholder="TA 会这样叫你"></label>`
            : `<div class="lv-me-fixed"><b>${esc(now.name || '用户')}</b><small>名字跟随酒馆当前人设</small></div>`}</div>
        ${!draft && data.avatarBox ? btn('faces', '从头像盒选', 'lv-paperbtn') : ''}
        ${choices.length ? `<details class="lv-me-choices"><summary>换成现成的身份 <small>${choices.length} 个</small>${icon('down', 14)}</summary><div>${choices.map((who, i) =>
            btn('use:' + i, `${face(who)}<span><b>${esc(who.name)}</b><small>${esc([who.label, snippet(who.persona)].filter(Boolean).join(' · '))}</small></span>`, 'lv-me-choice')).join('')}</div></details>` : ''}
        ${!editable && profile.tavern ? `<div class="lv-journal-paper"><b>酒馆当前人设</b>${longText(profile.tavern)}</div>` : ''}
        <label class="lv-field">人设<textarea name="persona" class="lv-textarea" rows="6" placeholder="${editable ? '年龄、外貌、职业、和 TA 的关系' : '留空就用酒馆人设'}">${esc(now.persona ?? '')}</textarea></label>
        ${contacts.length ? `<details class="lv-me-choices"><summary>对某个人换一种说法 ${icon('down', 14)}</summary><label class="lv-field">对谁<select name="contact">${contacts.map(c => `<option value="${esc(c.id)}">${esc(shownName(c))}</option>`).join('')}</select></label>
            <textarea name="override" aria-label="只对这个人用的人设" rows="4" class="lv-textarea" placeholder="留空就用上面那份"></textarea></details>` : ''}
        ${profile ? `<label class="lv-journal-check"><input type="checkbox" name="enabled" ${profile.enabled ? 'checked' : ''}>写进提示词</label>` : ''}
        <p class="lv-note">人设只给叙述者参考，<wbr>TA 不会一开始就知道这些。</p>
        <div class="lv-sheetactions">${btn('close', '取消')}${btn('save', '保存', 'lv-primary')}</div>`, {
        ariaLabel: '我的身份',
        wire(sheet, close) {
            const field = name => sheet.querySelector(`[name="${name}"]`);
            const select = field('contact');
            const paintFace = () => { sheet.querySelector('[data-face]').innerHTML = face({ avatar: shown() }); };
            if (select) {
                const load = () => { field('override').value = overrides[select.value] ?? data.getPersona(select.value).override; };
                load();
                select.onchange = load;
                field('override').oninput = () => { overrides[select.value] = field('override').value; };
            }
            sheet.querySelector('[type="file"]').onchange = async event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                try { avatar = await data.uploadAvatar(file); paintFace(); }
                catch (error) { showError(ctx, error); }
            };
            wire(sheet, {
                faces: () => avatarBox(ctx, 'me', sheet, value => { avatar = value; paintFace(); }),
                use: index => {
                    const who = choices[Number(index)];
                    field('name').value = who.name;
                    field('persona').value = who.persona;
                    avatar = who.avatar;
                    paintFace();
                    sheet.querySelector('.lv-me-choices').open = false;
                    field('name').focus();
                },
                save: async () => {
                    if (working) return;
                    const next = { persona: field('persona').value.trim(), avatar };
                    if (editable) {
                        next.name = field('name').value.trim();
                        if (!next.name) { field('name').focus(); return ui.toast('写个名字吧'); }
                    }
                    working = true;
                    try {
                        if (target) await data.saveIdentity(target, next);
                        else if (!draft) {
                            await data.setIdentity(next);
                            await data.setPersona({ enabled: field('enabled').checked, overrides });
                        }
                        close();
                        ui.toast('身份已保存');
                        onSaved?.(next);
                    } catch (error) { showError(ctx, error); }
                    finally { working = false; }
                },
            });
        },
    });
}
