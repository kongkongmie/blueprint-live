// 空明手札 · 这一轮：气泡下的一行用量、长按菜单里的入口、明细弹层（带了什么、想起了什么，当场能改）。
import { btn, esc, icon } from '../parts.js';
import { openNotebook } from './notebook.js';
import { showError, sw, wire } from './shared.js';

const short = n => (n < 1000 ? String(n) : n < 10000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n / 1000)}k`);
const full = n => Number(n).toLocaleString('en-US');
const about = exact => (exact ? '' : '约 ');

/** 每轮最后一条回信下面那行小字。 */
export const roundLine = (msgId, mark) => (mark ? btn('round:' + msgId, `${about(mark.exact)}${short(mark.input)} token${mark.recall ? ` · 小本本 ${mark.recall} 条` : ''}`, 'lv-roundline', '看这一轮带了什么') : '');

/** 长按菜单最上面的一条。 */
export const roundEntry = round => (round ? btn('open-round', `<span><small>这一轮</small><b>${about(round.exact)}${full(round.input)} token</b></span><em>${round.recall.length ? `小本本 ${round.recall.length} 条` : '看看带了什么'}</em>${icon('right', 15)}`, 'lv-roundentry') : '');

export function openRound(ctx, id, msgId, { editable = true, onChange = () => {} } = {}) {
    const { data, ui } = ctx;
    if (data.getSettings().developerMode !== true) return;
    const round = data.rounds.of(id, msgId);
    if (!round) return ui.toast('这一轮没有留下记录');
    const again = () => openRound(ctx, id, msgId, { editable, onChange });
    const group = data.getContact(id)?.kind === 'group';
    const book = group ? null : data.getNotebook(id);
    const live = key => book?.notes.find(n => n.id === key);
    const recall = round.recall.map(note => {
        const now = live(note.id);
        return `<li><p>${esc(now?.text ?? note.text)}</p><small>${esc(now?.category ?? note.category)}${note.pinned ? ' · 置顶，每轮都带' : ''}${now ? '' : ' · 后来划掉了'}</small>${now && editable ? `<div>${btn('note-edit:' + note.id, '改', 'lv-link')}${btn('note-drop:' + note.id, '忘掉', 'lv-link')}</div>` : ''}</li>`;
    }).join('');
    const apply = async (action, input) => {
        try { await data.editNotebook(id, book.saveId, action, input); again(); } catch (error) { showError(ctx, error); }
    };
    const edit = key => {
        const note = live(key);
        if (!note) return again();
        ui.sheet(`<form class="lv-richform"><h2>改一改这件事</h2><label class="lv-field">${esc(note.category)}<textarea name="text" rows="3" maxlength="240" required>${esc(note.text)}</textarea></label>
            <div class="lv-sheetactions">${btn('back', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">保存</button></div></form>`, {
            ariaLabel: '改记忆', wire: sheet => wire(sheet, { back: again }, {
                submit: e => apply('write', { id: key, category: note.category, weight: note.weight, text: e.target.elements.text.value.trim() }),
            }),
        });
    };
    const on = data.getSettings().rules.showRounds !== false;
    ui.sheet(`<div class="lv-round"><h2>这一轮</h2>
        <p class="lv-roundtotal"><span><small>带过去</small><b>${about(round.exact)}${full(round.input)}</b></span><span><small>回过来</small><b>${about(round.exactOutput)}${full(round.output)}</b></span><i>token</i></p>
        <ul class="lv-roundparts">${round.parts.map(p => `<li><span>${esc(p.title)}</span><i aria-hidden="true"><u style="width:${Math.max(1, Math.round(p.share * 100))}%"></u></i><b>${full(p.tokens)}</b></li>`).join('')}</ul>
        ${round.exact ? '<p class="lv-note">总数是线路报的实际用量，分项是估算。</p>' : ''}
        ${group ? '' : `<h3>小本本</h3>${recall ? `<ul class="lv-roundnotes">${recall}</ul>` : round.whole ? `<p class="lv-note">整本都带上了，共 ${round.whole} 条。</p>` : `<p class="lv-note">这一轮没用到小本本。${book.notes.length ? '' : '小本本还空着。'}</p>`}`}
        ${round.extra.length ? `<h3>还带上了</h3><p class="lv-roundextra">${round.extra.map(x => `<span>${esc(x.title)}${x.count > 1 ? ` <b>${x.count}</b>` : ''}</span>`).join('')}</p>` : ''}
        ${sw('round-show', '每轮都写在气泡下面', '不想看就关掉，长按仍能查', on)}
        <div class="lv-sheetactions">${group ? '' : btn('round-book', '翻小本本', 'lv-paperbtn')}${btn('close', '完成', 'lv-primary')}</div></div>`, {
        ariaLabel: '这一轮的用量与记忆', wire: sheet => wire(sheet, {
            'note-edit': edit,
            'note-drop': key => apply('delete', { id: key }),
            'round-book': () => openNotebook(ctx, id, 'book', again),
            'round-show': async (_, button) => {
                const next = button.getAttribute('aria-pressed') !== 'true';
                try { await data.updateSettings({ rules: { showRounds: next } }); button.setAttribute('aria-pressed', String(next)); onChange(); } catch (error) { showError(ctx, error); }
            },
        }),
    });
}
