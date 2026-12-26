// 空明手札 · 正文手机消息待确认：主屏 / 通讯录上的通知条 + 确认面板（新建联系人并导入 / 忽略）。
// 数据只经 data.getPendingStoryImports / confirmStoryImport / ignoreStoryImport，不碰存档。
import { nameBook } from '../../../src/apps/kit.js';
import { floorTarget, sameTarget } from './nickname.js';
import { personLabel } from './person-home.js';
import { btn, esc, icon } from '../parts.js';
import { showError, wire } from './shared.js';

function pendingOf(ctx) {
    if (!ctx.isEnabled() || !ctx.data.getPendingStoryImports) return [];
    const floor = ctx.data.floor?.status?.();
    if (floor?.historical || floor?.unsupportedGroup || (floor?.gated && floor.readOnly)) return [];
    return ctx.data.getPendingStoryImports().filter(p => p.status === 'pending');
}

/** 通知条：没有待确认的就是空串。 */
export function storyImportNote(ctx) {
    const list = pendingOf(ctx);
    if (!list.length) return '';
    const one = list.length === 1 ? list[0] : null;
    const text = one ? one.notice : `正文里有 ${list.length} 批手机消息等你确认要不要导入`;
    return `${btn('storyimport', `<span class="lv-importnote-text">${icon('letters', 15)}<span>${esc(text)}</span></span><span class="lv-importnote-go">查看 ${icon('right', 13)}</span>`, 'lv-importnote')}`;
}

function itemHTML(p, book) {
    const preview = p.messages.slice(0, 3).map(m => `<li class="${m.mine ? 'lv-mine' : ''}"><small>${esc(m.displayTime)}</small>${esc(m.speaker ? `${book.of(m.speaker)}：` : '')}${esc(m.rawText)}</li>`).join('');
    const more = p.messages.length > 3 ? `<li class="lv-more">还有 ${p.messages.length - 3} 条…</li>` : '';
    const who = p.groupName ? `群聊『${p.groupName}』` : `『${book.of(p.senderName)}』`;
    const action = p.groupName
        ? `<span class="lv-chip">等待匹配群聊</span>`
        : `${p.identityChoices ? `<select aria-label="正文人物身份"><option value="" disabled selected>请选择身份</option><option value="">新建联系人</option>${p.identityChoices.map(c => `<option value="${esc(c.id)}">${esc(personLabel(c, p.identityChoices))}</option>`).join('')}</select>` : ''}${btn(`confirm:${p.id}`, p.identityChoices ? '确认身份并导入' : '新建联系人并导入', 'lv-smallprimary')}`;
    return `<section class="lv-importitem"><h3>正文第 ${esc(String(p.floor))} 楼 · ${esc(who)}</h3><p class="lv-note">${esc(p.groupName ? '在通讯录建立群聊后，群名和成员姓名都能唯一匹配时才会导入。' : `${p.messages.length} 条手机消息；请核对姓名与备注后导入。`)}</p><ul class="lv-importlines">${preview}${more}</ul><div class="lv-options">${action}${btn(`ignore:${p.id}`, '不导入', 'lv-paperbtn')}</div></section>`;
}

export function openStoryImportSheet(ctx, { onChanged } = {}) {
    const { data, ui } = ctx;
    const expectedFloor = floorTarget(data.floor?.status?.());
    const body = () => {
        const list = pendingOf(ctx);
        const book = nameBook(data.getContacts?.());
        return list.length ? list.map(p => itemHTML(p, book)).join('') : `<p class="lv-note">没有待确认的了。</p>`;
    };
    ui.sheet(`<h2>正文里的手机消息</h2><p class="lv-note">请选择消息对应的联系人，也可以新建联系人。</p><div data-import-list>${body()}</div><div class="lv-sheetactions">${btn('close', '完成', 'lv-primary')}</div>`, {
        ariaLabel: '正文手机消息待确认',
        wire: (sheetEl, close) => {
            const current = () => {
                if (!expectedFloor || sameTarget(expectedFloor, data.floor.status())) return true;
                close();
                ui.toast('楼层或候选已变化，请重新确认');
                return false;
            };
            const redraw = () => { sheetEl.querySelector('[data-import-list]').innerHTML = body(); onChanged?.(); ui.refresh(); };
            wire(sheetEl, {
                confirm: async (id, button) => {
                    if (!current()) return;
                    const select = button.closest('section')?.querySelector('select');
                    if (select?.selectedIndex === 0) return ui.toast('请先选择对应的联系人或新建联系人');
                    try {
                        const r = await data.confirmStoryImport(id, { contactId: select?.value, expectedFloor });
                        ui.toast(`已导入 ${r.imported} 条消息`);
                        redraw();
                    } catch (e) { showError(ctx, e); }
                },
                ignore: async id => { if (!current()) return; try { await data.ignoreStoryImport(id, { expectedFloor }); redraw(); } catch (e) { showError(ctx, e); } },
            });
        },
    });
}
