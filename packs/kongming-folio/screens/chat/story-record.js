// 长按消息「记入剧情」：先给看要写进正文的那句，能改，点了才写。
import { btn, esc } from '../../parts.js';
import { run, showError, wire } from '../shared.js';

export function openStoryRecord(ctx, ctl, msgId) {
    const { ui } = ctx;
    let draft;
    try { draft = ctl.act('previewRecord', msgId); } catch (error) { return showError(ctx, error); }
    ui.sheet(`<form class="lv-story-record"><h2>记入剧情</h2>
        <p class="lv-note">会在正文末尾加一条旁白，写明只有你和${esc(draft.name)}知道。</p>
        ${draft.recorded ? '<p class="lv-note" role="status">这条已经记过了，再写会多一条。</p>' : ''}
        <label class="lv-field"><textarea name="text" rows="4" maxlength="240" required aria-label="要写进正文的话">${esc(draft.text)}</textarea></label>
        <div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button class="lv-primary" type="submit">${draft.recorded ? '再写一条' : '写进正文'}</button></div></form>`, {
        ariaLabel: '记入剧情',
        wire: (sheet, close) => wire(sheet, {}, { submit: async event => {
            const button = event.target.querySelector('[type=submit]');
            if (button.disabled) return;
            button.disabled = true;
            const saved = await run(ctx, ctl.act('recordMessage', msgId, { text: event.target.elements.text.value, chatId: draft.chatId }));
            if (!saved?.ok) { button.disabled = false; return; }
            if (sheet.isConnected) close();
            ui.toast('已写进正文末尾');
        } }),
    });
}
