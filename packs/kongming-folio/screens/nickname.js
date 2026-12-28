// 昵称只给用户看，清空即恢复本名。
import { btn, esc } from '../parts.js';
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
