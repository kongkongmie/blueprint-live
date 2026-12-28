import { openShare } from './share-card/index.js';
// 聊天的多选。同层：仅隐藏、回退到这之前、撤销；历史楼、正文生成中不出现。人生和主脑：删除、从这里分支、撤销。
import { describeMessagePlain, nameBook, shownMessage } from '../../../src/apps/kit.js';
import { btn, esc, icon } from '../parts.js';
import { branchFrom } from './chat-tools.js';
import { confirmMeetDelete, removeMeetRecords } from './chat/meet-records.js';
import { showError, wire } from './shared.js';

const HIDE_UNDO_MS = 8000;

export function createMessageSelect(ctx, { el, id, refresh }) {
    const { data, ui } = ctx;
    const picked = new Set();
    let selecting = false;
    let working = false;
    let hidden = null; // 刚隐藏的 id，供提示条撤销
    let removed = null; // 刚删掉的凭据（人生 / 主脑）
    let hiddenTimer = null;
    let confirm = null; // 打开着的回退确认层
    let seen = '';
    const win = () => el.ownerDocument?.defaultView;

    function status() {
        const st = data.floor?.status?.();
        return st?.gated && (st.threadIds?.includes(id) ?? st.contactId === id) ? st : null;
    }
    const inLife = () => !!data.chatEdit?.available(id);
    function available() {
        if (inLife()) return { life: true };
        const st = status();
        return data.isEnabled() && st && !st.historical && !st.readOnly && !st.generating && data.floor.previewRollback ? st : null;
    }
    const where = st => (st ? JSON.stringify([st.chatId, st.floorIndex, st.swipeId]) : '');
    const messages = () => (available() ? data.getMessages(id) : []);
    const canPick = msgId => messages().some(m => m.id === msgId);
    const sharing = () => data.plaza && data.isEnabled();
    function canShare(msgId) {
        if (!sharing()) return false;
        try { return data.plaza.draft('chat',id).entries.some(m => m.id === msgId); }
        catch { return false; }
    }
    const hiddenIds = () => (status() && available() ? data.floor.view({ threadId: id })?.hiddenIds ?? [] : []);

    function dropHidden() {
        if (hiddenTimer !== null) win()?.clearTimeout(hiddenTimer);
        hiddenTimer = null;
        hidden = null;
        removed = null;
    }
    function reset() {
        selecting = false;
        picked.clear();
    }

    /** 每次重画前调用：切楼、切候选或变为只读时退出多选。 */
    function sync() {
        const now = where(available());
        if (now !== seen) {
            reset();
            dropHidden();
            if (confirm?.isConnected) ui.closeSheet();
            confirm = null;
            seen = now;
        }
        if (!selecting) return;
        const ids = new Set(messages().map(m => m.id));
        for (const msgId of picked) if (!ids.has(msgId)) picked.delete(msgId);
    }

    function barHTML() {
        if (selecting) {
            const off = picked.size && !working ? '' : ' disabled';
            const action = (op, title, note) => `<button type="button" class="lv-btn lv-paperbtn lv-pickaction" data-act="${op}"${off}><b>${title}</b><small>${note}</small></button>`;
            const share = sharing() ? `<button type="button" class="lv-btn lv-paperbtn lv-sc-open" data-act="sel-share" title="最多 12 条"${off}>分享</button>` : "";
            if (inLife()) return `<div class="lv-pickbar" role="group" aria-label="所选消息操作">${share}${action('sel-delete', '删除', '线下画卡会连同正文删除')}${(picked.size === 1 ? action : (op, title, note) => action(op, title, note).replace(/( disabled)?>/, ' disabled>'))('sel-branch', '从这里分支', '只选一条，<wbr>从这句往后重新聊')}</div>`;
            return `<div class="lv-pickbar" role="group" aria-label="所选消息操作">${share}${action('sel-hide', '仅隐藏', '只在手机里不显示，<wbr>剧情仍然记得')}${action('sel-rollback', '回退到这之前', '从最早所选那一轮起<wbr>撤掉之后的记录')}</div>`;
        }
        const strip = (text, op) => `<div class="lv-undobar lv-chatnote" role="status"><span>${text}</span>${btn(op, '撤销', 'lv-link')}</div>`;
        const st = available();
        return (removed ? strip(`已删除 ${removed.count} 条`, 'sel-undelete') : '') + (hidden ? strip(`已隐藏 ${hidden.length} 条`, 'sel-unhide') : '')
            + (st?.canUndoRollback ? strip('已回退', 'sel-undo') : '');
    }

    /** 画底部条，并按状态收起 / 恢复输入栏（输入框本身不重建，没发的字还在）。 */
    function paint() {
        const region = el.querySelector('[data-region=select]');
        if (region) region.innerHTML = barHTML();
        el.querySelector('[data-region=compose]')?.toggleAttribute?.('data-selecting', selecting);
    }

    const countText = () => `已选 ${picked.size} 条`;
    const header = () => (selecting
        ? `<header class="lv-pickhead"><b role="status" data-pick-count>${countText()}</b>${inLife() ? btn('sel-all', '全选', 'lv-link') : ''}${btn('sel-exit', '取消', 'lv-link', '退出多选')}</header>`
        : null);

    function row(item, html, selectable) {
        const msg = item.msg;
        if (!selecting || !msg || !selectable.has(msg.id)) return html;
        const who = item.mine || msg.from === 'me' ? '我' : shownMessage(msg, nameBook(data.getContacts())).speaker || '对方';
        const label = `${who}：${msg.kind === 'retracted' ? '已撤回的消息' : describeMessagePlain(msg)}`.slice(0, 60);
        return `<div class="lv-pickrow"><div class="lv-pickbody" inert>${html}</div>`
            + `<button type="button" class="lv-pickhit" role="checkbox" aria-checked="${picked.has(msg.id)}" aria-label="选择 ${esc(label)}" data-act="sel-pick:${esc(msg.id)}">`
            + `<i aria-hidden="true">${icon('check', 13)}</i></button></div>`;
    }
    const rows = () => {
        const selectable = selecting ? new Set(messages().map(m => m.id)) : new Set();
        return (item, html) => row(item, html, selectable);
    };

    function focusPick(msgId) {
        const boxes = el.querySelectorAll?.('.lv-pickhit') ?? [];
        [...boxes].find(box => box.dataset.act === `sel-pick:${msgId}`)?.focus?.({ preventScroll: true });
    }
    function enter(msgId) {
        if (!available()) return;
        dropHidden();
        selecting = true;
        picked.clear();
        if (msgId && canPick(msgId)) picked.add(msgId);
        refresh();
        if (msgId) focusPick(msgId);
    }
    function exit() {
        reset();
        refresh();
    }

    const moreHTML = () => {
        const row = (op, title) => btn(op, title + icon('right', 16), 'lv-cardrow');
        const share = sharing()
            ? row('pz-chat', '分享聊天') : '';
        if (!available()) return share;
        const n = hiddenIds().length;
        return share + (messages().length ? row('sel-start', '多选消息') : '')
            + (n ? row('sel-restore', `显示已隐藏的 ${n} 条`) : '');
    };
    /** 「更多」弹层里这几项的处理。 */
    const moreHandlers = {
        'pz-chat': () => { ui.closeSheet(); openShare(el,ctx,'chat',id); },
        'sel-start': () => { ui.closeSheet(); enter(); },
        'sel-restore': async () => {
            ui.closeSheet();
            const messageIds = hiddenIds();
            if (!messageIds.length) return;
            try {
                await data.floor.unhideMessages({ threadId: id, messageIds });
                dropHidden();
                refresh();
            } catch (error) { showError(ctx, error); }
        },
    };
    /** 群聊平时没有「更多」，同层可操作时补一个。 */
    const groupMore = () => (moreHTML() ? btn('sel-more', icon('more', 20), 'lv-iconbtn', '更多群聊操作') : '');

    async function attempt(task) {
        if (working) return;
        working = true;
        paint();
        try { await task(); } catch (error) { showError(ctx, error); }
        finally {
            working = false;
            refresh();
        }
    }

    function showConfirm(preview) {
        const list = (title, items) => (items.length ? `<h3>${title}</h3><ul class="lv-picklist">${items.map(text => `<li>${esc(text)}</li>`).join('')}</ul>` : '');
        confirm = ui.sheet(
            `<h2>回退到这之前</h2><p class="lv-note">将撤掉 ${preview.roundCount} 轮、${preview.messageCount} 条消息。</p>`
            + list('涉及会话', preview.threads.map(t => `${nameBook(data.getContacts()).of(t.name, t.id)} · ${t.count} 条`))
            + list('一并撤掉的约定与记录', preview.events)
            + '<p class="lv-note">你说过的话会放回待发送。</p>'
            + `<div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}${btn('sel-confirm', '确认回退', 'lv-primary')}</div>`,
            {
                ariaLabel: '确认回退',
                wire: (sheet, close) => wire(sheet, {
                    'sel-confirm': (_, button) => {
                        if (button.disabled) return;
                        button.disabled = true;
                        confirm = null;
                        close();
                        return attempt(async () => {
                            await data.floor.rollback({ ticket: preview.ticket });
                            reset();
                        });
                    },
                }),
            },
        );
    }

    function deleteSelected(ids) {
        return attempt(async () => {
            const ticket = await data.chatEdit.deleteMessages(id, ids);
            reset();
            dropHidden();
            if (!ticket.count) return;
            removed = ticket;
            hiddenTimer = win()?.setTimeout(() => { hiddenTimer = null; removed = null; paint(); }, HIDE_UNDO_MS) ?? null;
        });
    }

    function deletePicked(ids) {
        if (working || !ids.length) return;
        const chosen = new Set(ids);
        const meetIds = messages().filter(message => chosen.has(message.id) && message.capsule?.candidates).map(message => message.id);
        if (!meetIds.length) return deleteSelected(ids);
        return confirmMeetDelete(ctx, {
            count: meetIds.length,
            ordinary: ids.length - meetIds.length,
            together: async () => {
                const warnings = await removeMeetRecords(ctx, meetIds);
                const remaining = ids.filter(messageId => !meetIds.includes(messageId));
                if (remaining.length) await deleteSelected(remaining);
                else { reset(); dropHidden(); refresh(); }
                if (warnings.length) ui.toast(warnings.join('；'));
            },
        });
    }

    const handlers = {
        ...moreHandlers,
        'sel-more': () => ui.sheet('<h2>群聊操作</h2><div class="lv-message-actions">' + moreHTML() + btn('close', '关闭', 'lv-link') + '</div>', {
            ariaLabel: '更多群聊操作',
            wire: sheet => wire(sheet, moreHandlers),
        }),
        'sel-exit': exit,
        'sel-all': () => {
            const all = messages().map(m => m.id);
            const full = all.every(msgId => picked.has(msgId));
            picked.clear();
            if (!full) for (const msgId of all) picked.add(msgId);
            refresh();
        },
        'sel-delete': () => deletePicked([...picked]),
        'sel-undelete': () => attempt(async () => {
            const ticket = removed;
            if (!ticket) return;
            await data.chatEdit.restoreMessages(ticket);
            dropHidden();
        }),
        'sel-share': () => openShare(el,ctx,'chat',id,picked),
        'sel-branch': () => { if (picked.size === 1 && !working) return branchFrom(ctx, id, [...picked][0]); },
        // 勾选只改这一个节点，键盘焦点不丢。
        'sel-pick': (msgId, button) => {
            if (!selecting || working) return;
            if (picked.has(msgId)) picked.delete(msgId);
            else picked.add(msgId);
            button.setAttribute('aria-checked', String(picked.has(msgId)));
            const count = el.querySelector('[data-pick-count]');
            if (count) count.textContent = countText();
            paint();
        },
        'sel-hide': () => attempt(async () => {
            if (!picked.size) return;
            const result = await data.floor.hideMessages({ threadId: id, messageIds: [...picked] });
            reset();
            if (!result.messageIds.length) return;
            hidden = result.messageIds;
            hiddenTimer = win()?.setTimeout(() => { hiddenTimer = null; hidden = null; paint(); }, HIDE_UNDO_MS) ?? null;
        }),
        'sel-unhide': () => attempt(async () => {
            const messageIds = hidden;
            if (!messageIds) return;
            await data.floor.unhideMessages({ threadId: id, messageIds });
            dropHidden();
        }),
        'sel-rollback': () => {
            const first = messages().find(m => picked.has(m.id));
            if (!first || working) return;
            const preview = data.floor.previewRollback({ threadId: id, messageId: first.id });
            if (preview.ok) return showConfirm(preview);
            ui.sheet(`<h2>现在不能回退</h2><p class="lv-note">${esc(preview.reason)}</p>${btn('close', '知道了', 'lv-primary')}`, { ariaLabel: '现在不能回退' });
        },
        'sel-undo': () => attempt(() => data.floor.undoRollback()),
    };

    const onKey = e => {
        if (!selecting || e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        exit();
    };
    el.addEventListener?.('keydown', onKey);
    ui.onLeave(() => {
        el.removeEventListener?.('keydown', onKey);
        dropHidden();
        reset();
    });
    seen = where(available());

    return { deletePicked, active: () => selecting, canPick, canShare, enter, header, rows, sync, paint, moreHTML, moreHandlers, groupMore, handlers };
}
