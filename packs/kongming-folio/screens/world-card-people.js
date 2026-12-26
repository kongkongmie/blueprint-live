import { shownName } from '../../../src/apps/kit.js';
import { btn, esc } from '../parts.js';
import { showError, wire } from './shared.js';

export function pickWorldCardPeople(ctx, onDone) {
    const { data, ui } = ctx;
    const people = data.getPendingFriends().filter(person => person.npc);
    // 沿用世界书勾选行，19px 控件加上下 12px 内边距。
    const rows = people.map((person, i) => '<label class="lv-lore-entry"><input type="checkbox" data-world-person="' + i
        + '"><span>' + esc(shownName(person)) + '</span></label>').join('');
    ui.sheet('<h2>想加谁进通讯录？</h2>' + (rows || '<p>还没有认出可以添加的人。</p>')
        + '<div class="lv-sheetactions">' + btn('later', '稍后', 'lv-paperbtn')
        + (people.length ? btn('add-world-people', '添加选中的人', 'lv-primary') : '') + '</div>', {
        ariaLabel: '选择要加的人',
        wire: (sheet, close) => wire(sheet, {
            later: () => { close(); onDone(); },
            'add-world-people': async (_, button) => {
                button.disabled = true;
                try {
                    const chosen = Array.from(sheet.querySelectorAll('[data-world-person]:checked')).filter(input => !input.disabled);
                    const failed = [];
                    for (const input of chosen) {
                        const person = people[Number(input.dataset.worldPerson)];
                        try {
                            await data.addContactFromPending(person.id);
                            input.checked = false;
                            input.disabled = true;
                        } catch { failed.push(shownName(person)); }
                    }
                    if (failed.length) return showError(ctx, '没加上：' + failed.join('、') + '。可以重试。');
                    close();
                    onDone();
                }
                finally { button.disabled = false; }
            },
        }),
    });
}