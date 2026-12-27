import { shownName } from '../../../src/apps/kit.js';
import { btn, esc } from '../parts.js';
import { showError, wire } from './shared.js';

const cardPeople = data => (data.getPendingFriends?.() ?? []).filter(person => person.cardPerson);

export function cardPeopleHint(data) {
    const people = cardPeople(data);
    if (!people.length) return '';
    return `<div class="lv-homeask"><span><b>这张卡里有 ${esc(people.map(shownName).join('、'))}</b></span>${btn('pick-card-people', '加好友', 'lv-smallprimary')}</div>`;
}

export function pickWorldCardPeople(ctx, onDone, { quick = false } = {}) {
    const { data, ui } = ctx;
    const people = quick ? cardPeople(data) : data.getPendingFriends().filter(person => person.npc);
    // 沿用世界书勾选行，19px 控件加上下 12px 内边距。
    const rows = quick ? '<div class="lv-options">' + people.map((person, i) => btn('add-one:' + i, '添加 ' + esc(shownName(person)), 'lv-paperbtn')).join('') + (data.markSinglePerson ? btn('one-person', '不对，这张卡就是一个人', 'lv-link') : '') + '</div>'
        : people.map((person, i) => '<label class="lv-lore-entry"><input type="checkbox" data-world-person="' + i
        + '"><span>' + esc(shownName(person)) + '</span></label>').join('');
    ui.sheet('<h2>想加谁进通讯录？</h2>' + (rows || '<p>还没有认出可以添加的人。</p>')
        + '<div class="lv-sheetactions">' + btn('later', '稍后', 'lv-paperbtn')
        + (!quick && people.length ? btn('add-world-people', '添加选中的人', 'lv-primary') : '') + '</div>', {
        ariaLabel: '选择要加的人',
        wire: (sheet, close) => wire(sheet, {
            later: () => { close(); onDone(); },
            'one-person': async () => {
                try { await data.markSinglePerson(); close(); onDone(); ui.toast('好，卡名放回通讯录了'); }
                catch (error) { showError(ctx, error); }
            },
            'add-one': async (i, button) => {
                button.disabled = true;
                try {
                    const person = people[Number(i)];
                    await data.addContactFromPending(person.id);
                    if (!sheet.isConnected) return;
                    button.textContent = `已添加 ${shownName(person)}`;
                    sheet.querySelector('[data-act=later]').textContent = '完成';
                } catch (error) { button.disabled = false; showError(ctx, error); }
            },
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