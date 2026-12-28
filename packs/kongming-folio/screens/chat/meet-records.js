import { btn, esc } from '../../parts.js';
import { showError, wire } from '../shared.js';

export function meetRecords({ data }, contactId) {
    const { lifeId } = data.context.get();
    return lifeId == null ? [] : data.lifeMeet?.listMeets({ lifeId, contactId }) ?? [];
}

export async function removeMeetRecords({ data }, ids) {
    const { lifeId } = data.context.get();
    const warnings = new Set();
    for (const sessionId of ids) {
        const result = await data.lifeMeet.removeMeet({ lifeId, sessionId });
        if (result.warning) warnings.add(result.warning);
    }

    return [...warnings];
}

export function confirmMeetDelete(ctx, { together, count = 1, ordinary = 0, detail = '' }) {
    const sheet = ctx.ui.sheet('<h2>删除线下记录？</h2>'
        + '<p class="lv-note">酒馆里的正文和相关记忆都会一起删除，删了找不回来。</p>'
        + '<p class="lv-note">线下记录 ' + count + ' 场。'
        + (ordinary ? '普通消息 ' + ordinary + ' 条，普通消息可以撤销。' : '')
        + esc(detail) + '</p>'
        + '<div class="lv-sheetactions">' + btn('close', '取消', 'lv-paperbtn')
        + btn('delete-meet', '删除', 'lv-primary lv-life-danger') + '</div>', {
        ariaLabel: '确认删除线下记录',
        wire: (sheet, close) => wire(sheet, {
            'delete-meet': async (_, button) => {
                if (button.disabled) return;
                button.disabled = true;
                try { await together(); if (sheet.isConnected) close(); }
                catch (error) { showError(ctx, error); button.disabled = false; }
            },
        }),
    });
    sheet?.querySelector('[data-act="close"]')?.focus({ preventScroll: true });
}

export function openMeetRecords(page, refresh) {
    const { ctx, data, id, ui } = page;
    const records = meetRecords(ctx, id);
    const { lifeId } = data.context.get();
    const reopen = () => openMeetRecords(page, refresh);
    ui.sheet('<h2>线下记录</h2>' + (records.map((record, i) => {
        const date = record.at == null ? '时间未记录' : new Date(record.at).toLocaleString('zh-CN');
        return '<section class="lv-branch"><small>' + esc(date) + ' · ' + (record.kind === 'stage' ? '对戏' : '长文')
            + ' · ' + (record.collected ? '已收成画卡' : '未收成画卡') + '</small>'
            + '<p>' + esc((record.summary || '暂无摘要').split('\n')[0].slice(0, 100)) + '</p><div>'
            + btn('read:' + i, '重读', 'lv-paperbtn')
            + (record.collected ? '' : btn('collect:' + i, '收好', 'lv-paperbtn'))
            + btn('drop:' + i, '删除', 'lv-link') + '</div></section>';
    }).join('') || '<p class="lv-note">还没有线下记录</p>') + btn('close', '完成', 'lv-primary'), {
        ariaLabel: '线下记录',
        wire: (sheet, close) => wire(sheet, {
            read: i => {
                close();
                ui.navigate('chat/' + id + '/pages/' + records[i].sessionId);
            },
            collect: async (i, button) => {
                button.disabled = true;
                try {
                    await data.lifeMeet.collectMeet({ lifeId, sessionId: records[i].sessionId });
                    refresh();
                    reopen();
                } catch (error) { showError(ctx, error); button.disabled = false; }
            },
            drop: i => confirmMeetDelete(ctx, { together: async () => {
                const warnings = await removeMeetRecords(ctx, [records[i].sessionId]);
                refresh();
                reopen();
                if (warnings.length) ui.toast(warnings.join('；'));
            } }),
        }),
    });
}
