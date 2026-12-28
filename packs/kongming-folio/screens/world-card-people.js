import { shownName } from '../../../src/apps/kit.js';
import { btn, esc, portrait } from '../parts.js';
import { showError, wire } from './shared.js';

const FEW = 6; // 卡里就这几位时，点名字直接加；再多就勾选
const cardPeople = data => (data.getPendingFriends?.() ?? []).filter(person => person.cardPerson);
const nameList = names => names.slice(0, FEW).join('、') + (names.length > FEW ? ` 等 ${names.length} 位` : '');
// 卡里认出来的人没有单独的简介，就露一截人设。
const about = person => (person.brief && person.brief !== '卡里的人' ? person.brief : String(person.personaCard ?? '').replace(/\s+/g, ' ').trim().slice(0, 60));

export function cardPeopleHint(data) {
    const people = cardPeople(data);
    if (!people.length) return '';
    return `<div class="lv-homeask"><span><b>这张卡里有 ${esc(nameList(people.map(shownName)))}</b></span>${btn('pick-card-people', '加好友', 'lv-smallprimary')}</div>`;
}

export function pickWorldCardPeople(ctx, onDone, { quick = false } = {}) {
    const people = quick ? cardPeople(ctx.data) : ctx.data.getPendingFriends().filter(person => person.npc);
    if (quick && people.length <= FEW) return pickFew(ctx, people, onDone);
    pickMany(ctx, people, { onDone, onePerson: quick });
}

const onePersonBtn = data => (data.markSinglePerson ? btn('one-person', '不对，这张卡就是一个人', 'lv-link') : '');
const markOne = (ctx, close, onDone) => async () => {
    try { await ctx.data.markSinglePerson(); close(); onDone(); ctx.ui.toast('好，卡名放回通讯录了'); }
    catch (error) { showError(ctx, error); }
};

function pickFew(ctx, people, onDone) {
    const { data, ui } = ctx;
    ui.sheet('<h2>想加谁进通讯录？</h2><div class="lv-options">' + people.map((person, i) => btn('add-one:' + i, '添加 ' + esc(shownName(person)), 'lv-paperbtn')).join('') + onePersonBtn(data) + '</div>'
        + '<div class="lv-sheetactions">' + btn('later', '稍后', 'lv-paperbtn') + '</div>', {
        ariaLabel: '选择要加的人',
        wire: (sheet, close) => wire(sheet, {
            later: () => { close(); onDone(); },
            'one-person': markOne(ctx, close, onDone),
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
        }),
    });
}

/** 勾选着加。没加上的人留在单子里，说清是谁、为什么。 */
export function pickMany(ctx, people, { onDone = () => {}, onePerson = false, picked = [], note = '' } = {}) {
    const { data, ui } = ctx;
    const on = new Set(picked);
    const row = (person, i) => `<label class="lv-lore-entry"><input type="checkbox" data-world-person="${i}" ${on.has(person.id) ? 'checked' : ''}>${portrait(person, '', person.avatarUrl || '')}<span><b>${esc(shownName(person))}</b>${about(person) ? `<small>${esc(about(person))}</small>` : ''}</span></label>`;
    ui.sheet(`<div class="lv-clean-heading"><h2>想加谁进通讯录？</h2>${people.length > 1 ? btn('pick-all', '全选', 'lv-paperbtn') : ''}</div>
        ${note ? `<p class="lv-note" role="status">${esc(note)}</p>` : ''}
        <div class="lv-manypeople">${people.map(row).join('') || '<p>还没有认出可以添加的人。</p>'}${onePerson ? onePersonBtn(data) : ''}</div>
        <div class="lv-sheetactions">${btn('later', note ? '完成' : '稍后', 'lv-paperbtn')}${people.length ? btn('add-world-people', '添加', 'lv-primary') : ''}</div>`, {
        ariaLabel: '选择要加的人',
        wire: (sheet, close) => {
            const boxes = Array.from(sheet.querySelectorAll('[data-world-person]'));
            const add = sheet.querySelector('[data-act=add-world-people]'), all = sheet.querySelector('[data-act=pick-all]');
            const chosen = () => boxes.filter(box => box.checked).map(box => people[Number(box.dataset.worldPerson)]);
            const sync = () => {
                const count = chosen().length;
                if (add) { add.disabled = !count; add.textContent = count ? `添加 ${count} 位` : '添加'; }
                if (all) all.textContent = count === people.length ? '取消全选' : '全选';
            };
            wire(sheet, {
                later: () => { close(); onDone(); },
                'one-person': markOne(ctx, close, onDone),
                'pick-all': () => {
                    const next = chosen().length < people.length;
                    for (const box of boxes) box.checked = next;
                    sync();
                },
                'add-world-people': async () => {
                    const ids = chosen().map(person => person.id);
                    for (const control of [add, all, ...boxes]) if (control) control.disabled = true;
                    add.textContent = '正在添加…';
                    try {
                        const { added, failed } = await data.addContactsFromPending(ids);
                        const done = added.length ? `加好了 ${added.length} 位` : '';
                        if (!sheet.isConnected) return;
                        if (!failed.length) { close(); onDone(); return ui.toast(done); }
                        const left = new Set(failed.map(person => person.id)), gone = new Set(added.map(person => person.id));
                        const why = [...new Set(failed.map(person => person.message))].join('；');
                        pickMany(ctx, people.filter(person => !gone.has(person.id)), { onDone, onePerson, picked: left,
                            note: `${done ? done + '，' : ''}没加上：${nameList(failed.map(person => person.name))}（${why}）` });
                    } catch (error) {
                        for (const control of [all, ...boxes]) if (control) control.disabled = false;
                        sync();
                        showError(ctx, error);
                    }
                },
            }, { change: sync });
            sync();
        },
    });
}
