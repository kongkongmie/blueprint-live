// 「记入剧情」：聊天里长按的一条，或从 TA 手机里截的一条。先给看要写进正文的那句，能改，点了才写。
import { btn, esc } from '../../parts.js';
import { run, showError, wire } from '../shared.js';

export function openStoryRecord(ctx, ctl, msgId) {
    try { recordSheet(ctx, ctl.act('previewRecord', msgId), options => ctl.act('recordMessage', msgId, options)); } catch (error) { showError(ctx, error); }
}
export function openClipRecord(ctx, contactId, ref, onClose) {
    const { data } = ctx;
    try { recordSheet(ctx, data.previewStoryClip(contactId, ref), options => data.markMessagesForStory(contactId, [], options).then(() => ({ ok: true })), onClose); } catch (error) { showError(ctx, error); onClose(); }
}

function recordSheet(ctx, draft, save, onClose) {
    const { ui } = ctx;
    ui.sheet(`<form class="lv-story-record"><h2>记入剧情</h2>
        <p class="lv-note">会在正文末尾加一条旁白，写明只有你和${esc(draft.name)}知道。</p>
        ${draft.recorded ? '<p class="lv-note" role="status">这条已经记过了，再写会多一条。</p>' : ''}
        <label class="lv-field"><textarea name="text" rows="4" maxlength="240" required aria-label="要写进正文的话">${esc(draft.text)}</textarea></label>
        <div class="lv-sheetactions">${btn(onClose ? 'back' : 'close', '取消', 'lv-paperbtn')}<button class="lv-primary" type="submit">${draft.recorded ? '再写一条' : '写进正文'}</button></div></form>`, {
        ariaLabel: '记入剧情',
        wire: (sheet, close) => wire(sheet, { back: () => onClose() }, { submit: async event => {
            const button = event.target.querySelector('[type=submit]');
            if (button.disabled) return;
            button.disabled = true;
            const saved = await run(ctx, save({ text: event.target.elements.text.value, chatId: draft.chatId }));
            if (!saved?.ok) { button.disabled = false; return; }
            if (sheet.isConnected) (onClose ?? close)();
            ui.toast('已写进正文末尾');
        } }),
    });
}
