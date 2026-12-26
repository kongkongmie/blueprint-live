// 昵称：只是给用户看的称呼。资料页、个人主页和聊天菜单共用：点铅笔就地改，回车或点别处保存，清空就恢复本名。
import { realNameLine, shownName } from '../../../src/apps/kit.js';
import { btn, esc, icon } from '../parts.js';
import { showError, wire } from './shared.js';

export function floorTarget(floor) {
    if (!floor?.gated) return undefined;
    const { chatId, floorIndex, swipeId } = floor;
    return { chatId, floorIndex, swipeId };
}

export function sameTarget(target, floor) {
    return target && floor?.gated && !floor.historical && !floor.readOnly && !floor.generating
        && target.chatId === floor.chatId && target.floorIndex === floor.floorIndex && target.swipeId === floor.swipeId;
}

/** 现在能不能改：能就返回写入时要带的参数。同层回看历史楼、生成中、总开关关着都不能改。 */
export function nickTarget({ data, isEnabled }) {
    if (isEnabled && !isEnabled()) return null;
    const floor = data.floor?.status?.();
    if (!floor?.gated) return {};
    const expectedFloor = floorTarget(floor);
    return sameTarget(expectedFloor, floor) ? { expectedFloor } : null;
}

const renamable = c => !c.isBrain && c.kind !== 'group';

async function save(ctx, contact, value, target) {
    const remark = value.trim();
    if (remark === String(contact.remark ?? '')) return;
    try {
        await ctx.data.updateContactNote(contact.id, { remark, ...target });
        ctx.ui.toast(remark ? `以后显示「${remark}」` : '已恢复本名');
    } catch (error) { showError(ctx, error); }
}

/**
 * 名字 + 铅笔 + 小字（本名和 extra）。把 html 放进弹层，handlers 并进那一层的 wire。
 * 保存后只重画这一块，不重开弹层：失焦时用户可能正要点别的按钮。
 */
export function nickBlock(ctx, contact, { extra = [], tag = 'h2', status, onSaved } = {}) {
    const { data } = ctx;
    const inner = c => `<div class="lv-nickrow"><${tag}>${esc(shownName(c))}</${tag}>${renamable(c) && nickTarget(ctx) ? btn('nick', icon('edit', 15), 'lv-iconbtn lv-nickedit', '改昵称') : ''}</div>
        <small>${status == null ? [realNameLine(c), ...extra].filter(Boolean).map(esc).join(' · ') : '<i class="lv-dot"></i>' + esc(status)}</small>`;
    const edit = (_, button) => {
        const box = button.closest('[data-nick]'), c = data.getContact(contact.id), target = nickTarget(ctx);
        if (!box || !c) return;
        if (!target) { box.innerHTML = inner(c); return ctx.ui.toast('现在只能看，不能改'); }
        box.innerHTML = `<input class="lv-nickinput" name="nickname" maxlength="24" autocomplete="off" aria-label="昵称" value="${esc(c.remark ?? '')}" placeholder="${esc(c.name)}">
            <small>清空就用本名</small>`;
        const input = box.querySelector('input');
        let done = false;
        const finish = async keep => {
            if (done) return;
            done = true;
            if (keep) await save(ctx, c, input.value, target);
            const now = data.getContact(contact.id) ?? c;
            if (box.isConnected !== false) box.innerHTML = inner(now);
            if (keep || status != null) onSaved?.(now);
        };
        input.onkeydown = event => {
            if (event.isComposing) return;
            if (event.key === 'Enter') { event.preventDefault(); void finish(true); }
            else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); void finish(false); }
        };
        input.onblur = () => void finish(true);
        input.focus();
        input.select?.();
    };
    return { html: `<div data-nick>${inner(contact)}</div>`, handlers: { nick: edit } };
}

/** 聊天「⋯」里的入口：一张只改昵称的小纸。 */
export function openNickSheet(ctx, contactId, { onSaved } = {}) {
    const { data, ui } = ctx, c = data.getContact(contactId);
    if (!c || !renamable(c) || !nickTarget(ctx)) return;
    ui.sheet(`<form class="lv-richform"><h2>改昵称</h2><label class="lv-field">昵称<input name="nickname" maxlength="24" autocomplete="off" value="${esc(c.remark ?? '')}" placeholder="${esc(c.name)}"></label>
        <p class="lv-note">本名：${esc(c.name)}<br>昵称仅自己可见，清空后恢复本名。</p>
        <div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button class="lv-primary">保存</button></div></form>`, {
        ariaLabel: '改昵称',
        wire: (sheet, close) => wire(sheet, {}, { submit: async e => {
            const target = nickTarget(ctx);
            if (!target) return ui.toast('现在只能看，不能改');
            await save(ctx, c, String(e.target.elements.nickname.value), target);
            close();
            onSaved?.();
        } }),
    });
}
