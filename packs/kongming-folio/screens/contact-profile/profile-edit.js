import { avatarBox } from '../avatar/box.js';
import { shownName } from '../../../../src/apps/kit.js';
import { buildPromptPreview } from '../../../../src/apps/prompt-preview.js';
import { btn, esc, portrait } from '../../parts.js';
import { notebookEntry, openNotebook } from '../notebook.js';
import { npcPicker } from '../npc-picker.js';
import { savesSection } from '../saves.js';
import { avatarFieldHTML, showError, sw, wire } from '../shared.js';
import { openDossier } from '../dossier.js';
import { openCardCleanSheet, openLoreInsertSheet, openProfileDeckSheet, profileDeckSummary } from '../profile-deck.js';
import { openLooks } from '../draw.js';
import { openContactStickerPacksSheet } from './contact-stickers.js';
import { showPromptPreviewSheet } from './prompt-preview-sheet.js';
import { showPhoneContactExport } from './phone-contact.js';
import { nickTarget } from '../nickname.js';

export function openContactEditSheet(ctx, contactId, { onUpdated, onBack, deleting } = {}) {
    const { data, ui } = ctx;
    const c0 = data.getContact(contactId);
    if (!c0) return;

    const editTarget = nickTarget(ctx);
    const phoneOnly = c0.personaSource === 'phone';
    const canDelete = !c0.isBrain && data.deleteContact && data.context?.get().lifeId != null && ctx.isEnabled();
    const confirmDelete = () => ui.sheet(`<h2>删除${esc(shownName(c0))}的存档？</h2>
        <p>你们的聊天、约定、日程和小本本会一起删掉，无法恢复。TA 发过的动态还在，酒馆里线下模式的聊天记录也还在。</p>
        <div class="lv-sheetactions">${btn('keep', '留着', 'lv-paperbtn')}${btn('delete', '删除', 'lv-primary lv-life-danger')}</div>`, {
        ariaLabel: '删除联系人',
        wire: (s, close) => wire(s, {
            keep: () => deleting ? close() : paint(),
            delete: async (_, button) => {
                button.disabled = true;
                try {
                    await data.deleteContact(contactId, { confirm: true });
                    close();
                    ui.navigate('contacts');
                    ui.toast('已删除');
                } catch (err) { button.disabled = false; showError(ctx, err); }
            },
        }),
    });
    if (deleting && canDelete) return confirmDelete();
    const form = {
        remark: c0.remark ?? '', signature: c0.signature ?? '',
        avatar: c0.avatar ?? '',
        persona: c0.personaCard ?? '',
        chatVoice: c0.chatVoice ?? '',
        city: c0.city ?? '',
        worldMode: c0.worldMode ?? 'co_world',
        routineEnabled: !!c0.routineEnabled,
        allowWebShare: c0.allowWebShare === true ? 'on' : (c0.allowWebShare === false ? 'off' : 'default'),
    };

    const syncFrom = root => {
        for (const k of ['remark', 'signature', 'avatar', 'persona', 'chatVoice', 'city', 'worldMode', 'allowWebShare']) {
            const node = root?.querySelector?.(`[name="${k}"]`);
            if (node && typeof node.value === 'string' && ('tagName' in node || node.value !== '')) form[k] = node.value;
        }
    };

    const showPromptPreview = () => showPromptPreviewSheet(ctx, buildPromptPreview(data, contactId),
        { paint, onUpdated, contactId, phoneOnly, showPromptPreview });

    const paint = () => {
        const c = data.getContact(contactId) ?? c0;
        const sourceTag = phoneOnly
            ? '<span class="lv-chip lv-chip-phone">纯手机好友</span>'
            : `<span class="lv-chip">角色卡好友${c.homeChat?.charName ? ` · 来自 ${esc(c.homeChat.charName)}` : ''}</span>`;

        const worldFields = phoneOnly
            ? `<label class="lv-field">TA 的时间<select name="worldMode"><option value="co_world" ${form.worldMode === 'co_world' ? 'selected' : ''}>跟现实同步（时刻与天气和你一样）</option><option value="parallel" ${form.worldMode === 'parallel' ? 'selected' : ''}>自定义时间</option></select></label>`
                + sw('toggle-routine', '让 TA 主动来找我', 'TA 有自己的作息，想起你就发消息', form.routineEnabled)
            : '';

        const canSearchText = data.canContactSearch?.(contactId) ? '现在会转' : '现在不转';
        const webShareField = data.capabilities?.localTools ? '' : `<label class="lv-field">转真实网页（${esc(canSearchText)}）<select name="allowWebShare"><option value="default" ${form.allowWebShare === 'default' ? 'selected' : ''}>跟随设置</option><option value="on" ${form.allowWebShare === 'on' ? 'selected' : ''}>会转（设置里也要打开）</option><option value="off" ${form.allowWebShare === 'off' ? 'selected' : ''}>不转（只发 AI 编的分享）</option></select></label>`;

        const actions = `<div class="lv-options lv-contact-actions">${data.getSettings().developerMode === true ? btn('preview-prompt', '本轮提示词预览', 'lv-paperbtn') : ''}${btn('contact-stickers', 'TA 的表情包', 'lv-paperbtn')}${phoneOnly ? btn('export-phone', '导出 JSON', 'lv-paperbtn') : ''}</div>`;
        const deck = () => openProfileDeckSheet(ctx, contactId, { onBack: paint, onUpdated });
        const updated = () => { onUpdated?.(); deck(); };
        const cardSrc = data.getContactAvatar?.(contactId, { defaultOnly: true }) || '';
        const photo = value => portrait({ ...c, avatar: '' }, '', value || cardSrc);
        const preview = value => data.avatarBox && c.kind !== 'group' ? btn('faces', photo(value) + '<small>头像盒</small>', 'lv-face-open') : photo(value)
            + `<small class="lv-source">${value ? '使用自定义头像' : cardSrc ? '使用角色卡头像' : '使用默认头像'}</small><small class="lv-default-source">使用默认头像</small>`;
        const avatarBlock = avatarFieldHTML({
            title: '编辑头像路径', collapsible: true,
            faceHTML: preview(form.avatar),
            inputName: 'avatar',
            fileAttr: 'data-avatar-file',
            resetAct: 'reset-avatar',
            value: form.avatar,
            placeholder: phoneOnly ? '图片链接、站内路径，或点下方选本地图' : '留空沿用角色卡头像',
        });

        ui.sheet(
            `<h2 class="lv-profile-title">${esc(shownName(c))}<small>编辑档案</small></h2>`
            + savesSection(data, contactId)
            + (ctx.isEnabled() && data.getNotebook && data.getPhoneState().threads[contactId]?.kind !== 'group' ? notebookEntry() : '')
            + `<p class="lv-note lv-identity">${sourceTag} 保存后下一句就生效。</p>`
            + actions
            + profileDeckSummary(data, contactId)
            + `<form class="lv-formstack" data-form="edit-profile">`
            + avatarBlock
            + btn('npc-picker', '默认头像 · 换脸与画风', 'lv-paperbtn')
            + (data.draw?.available && ctx.isEnabled() && data.draw.settings().enabled && c.kind !== 'group' ? btn('looks', '画照片时的长相', 'lv-paperbtn') : '')
            + `<label class="lv-field">昵称<input name="remark" maxlength="24" value="${esc(form.remark)}" placeholder="${esc(c.name)}"${nickTarget(ctx) || c.kind === 'group' ? '' : ' disabled'}></label>`
            + `<label class="lv-field">个性签名<input name="signature" maxlength="80" value="${esc(form.signature)}"></label>`
            + `<label class="lv-field">${phoneOnly ? '手机人设（不限字数）' : '人设补充 / 手机印象（不限字数）'}<textarea name="persona" rows="4" class="lv-textarea" placeholder="写给手机里的 TA 的人物设定…">${esc(form.persona)}</textarea></label>`
            + `<label class="lv-field">网聊口吻（不限字数）<textarea name="chatVoice" rows="2" class="lv-textarea" placeholder="例如：回消息慢半拍、常用句末「唔」、从不发感叹号">${esc(form.chatVoice)}</textarea></label>`
            + worldFields
            + webShareField
            + `<label class="lv-field">所在城市<input name="city" maxlength="40" value="${esc(form.city)}" placeholder="例如：上海、杭州（只存城市名）"></label>`
            + `<div class="lv-sheetactions">${onBack ? btn('back-card', '返回') : btn('close', '关闭')}<button class="lv-primary">保存档案</button></div>`
            + `</form>` + (canDelete ? btn('ask-delete', '永久删除联系人及聊天存档', 'lv-link lv-delete-contact') : ''),
            {
                ariaLabel: '联系人档案与人设',
                wire: (s, close) => wire(s, {
                    'open-save': async chatId => {
                        try { await data.openContactSave(contactId, chatId); close(); }
                        catch (error) { showError(ctx, error); }
                    },
                    'back-card': () => onBack(),
                    'ask-delete': () => confirmDelete(),
                    looks: () => { syncFrom(s); openLooks(ctx, contactId, { onBack: paint }); },
                    faces: () => {
                        syncFrom(s);
                        avatarBox(ctx, contactId, s, value => {
                            form.avatar = value;
                            s.querySelector('[name="avatar"]').value = value;
                            s.querySelector('[data-avatar-preview]').innerHTML = preview(value);
                        });
                    },
                    'npc-picker': () => { syncFrom(s); npcPicker(ctx, c, form.avatar || cardSrc, paint); },
                    journal: tab => { syncFrom(s); openNotebook(ctx, contactId, tab, paint); },
                    'toggle-routine': () => { syncFrom(s); form.routineEnabled = !form.routineEnabled; paint(); },
                    'preview-prompt': () => showPromptPreview(),
                    'open-deck': () => { syncFrom(s); deck(); },
                    'open-dossier': () => { syncFrom(s); openDossier(ctx, { contactId, onBack: paint }); },
                    'profile-clean': () => { syncFrom(s); openCardCleanSheet(ctx, contactId, { onCancel: paint, onDone: updated }); },
                    'profile-lore': () => { syncFrom(s); openLoreInsertSheet(ctx, contactId, { onBack: paint, onInserted: updated }); },
                    'contact-stickers': () => openContactStickerPacksSheet(ctx, contactId, { onBack: () => paint(), onUpdated }),
                    'export-phone': () => showPhoneContactExport(ctx, contactId, paint),
                    'reset-avatar': () => {
                        syncFrom(s);
                        form.avatar = '';
                        const inputEl = s.querySelector('[name="avatar"]');
                        if (inputEl) inputEl.value = '';
                        const box = s.querySelector('[data-avatar-preview]');
                        if (box) box.innerHTML = preview('');
                        ui.toast('已切换为默认头像，点「保存档案」生效');
                    },
                }, {
                    input: e => {
                        if (e.target?.name && e.target.name in form) form[e.target.name] = e.target.value;
                        if (e.target?.name === 'avatar') {
                            const box = s.querySelector('[data-avatar-preview]');
                            if (box) box.innerHTML = preview(e.target.value);
                        }
                    },
                    change: async e => {
                        if (e.target?.name === 'worldMode' || e.target?.name === 'allowWebShare') form[e.target.name] = e.target.value;
                        if (e.target?.matches?.('[data-avatar-file]')) {
                            try {
                                const dataUrl = await data.uploadAvatar(e.target.files?.[0]);
                                form.avatar = dataUrl;
                                const inputEl = s.querySelector('[name="avatar"]');
                                if (inputEl) inputEl.value = dataUrl;
                                const box = s.querySelector('[data-avatar-preview]');
                                if (box) box.innerHTML = preview(dataUrl);
                                ui.toast('已载入图片，点「保存档案」生效');
                            } catch (err) { showError(ctx, err); }
                        }
                    },
                    submit: async e => {
                        const elMap = e.target?.elements ?? {};
                        const remark = String(elMap.remark?.value ?? form.remark ?? '');
                        const avatar = elMap.avatar !== undefined ? String(elMap.avatar.value ?? '') : form.avatar;
                        const persona = String(elMap.persona?.value ?? form.persona ?? '');
                        const chatVoice = String(elMap.chatVoice?.value ?? form.chatVoice ?? '');
                        const city = String(elMap.city?.value ?? form.city ?? '');
                        const worldMode = String(elMap.worldMode?.value ?? form.worldMode ?? 'co_world');
                        const rawAllow = String(elMap.allowWebShare?.value ?? form.allowWebShare ?? 'default');
                        const mappedAllow = rawAllow === 'on' ? true : (rawAllow === 'off' ? false : null);
                        try {
                            if (!editTarget || !nickTarget(ctx)) return ui.toast('现在只能看，不能改');
                            await data.updateContactNote(contactId, { remark, signature: elMap.signature?.value ?? form.signature, ...editTarget, ...(elMap.avatar !== undefined || avatar !== (c0.avatar ?? '') ? { avatar } : {}) });
                            await data.updateContactPersona(contactId, { persona, chatVoice });
                            await data.setContactCity(contactId, { city });
                            if (typeof data.setContactWebShare === 'function') await data.setContactWebShare(contactId, mappedAllow);
                            if (phoneOnly) await data.updateContactWorld(contactId, { worldMode, routineEnabled: form.routineEnabled });
                            ui.toast('联系人档案已保存');
                            close();
                            onUpdated?.();
                        } catch (err) { showError(ctx, err); }
                    },
                }),
            },
        );
    };
    paint();
}
