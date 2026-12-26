import { btn, esc } from '../../parts.js';
import { openOfflineMeetSheet } from '../contact-profile.js';
import { run } from '../shared.js';

export function meetingHandlers(page, meetSheet) {
    const { ctx, ui, data, id, ctl, life, lastRead, cards } = page;
    return {
        offlinemeet: () => openOfflineMeetSheet(ctx, ctl.view().contact),
        'resume-meet': () => page.meeting.lifeId === data.context.get().lifeId ? ui.navigate('chat/' + page.meeting.contactId + '/pages') : ui.toast('请回到上次使用线下模式的人生'),
        reread: ref => {
            lastRead.set(data, { lifeId: data.context.get().lifeId, contact: id, card: cards.get(ref) });
            ui.navigate('chat/' + id + '/pages/' + ref);
        },
        openmeet: async () => { if (life) return ui.navigate('chat/' + id + '/pages'); const r = await run(ctx, ctl.act('openMeet')); if (r.ok) meetSheet(); },
        recap: () => {
            const v = ctl.view();
            ui.sheet(`<h2>本次线下模式</h2><p>带进正文的近况（沿用正文时间）</p><ul>${v.meeting.lines.map(t => `<li>${esc(t)}</li>`).join('')}</ul>${btn('close', '回到对话', 'lv-primary')}`, { ariaLabel: '本次线下模式' });
        },
        part: async () => { const r = await run(ctx, ctl.act('part')); if (r.ok) ui.toast('已散场 · 手机纪事已更新'); },
    };
}
