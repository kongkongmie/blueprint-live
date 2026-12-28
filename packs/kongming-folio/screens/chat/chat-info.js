import { writableChat } from '../../../../src/apps/contacts-view.js';
import { feedLabel } from '../../../../src/apps/feed-view.js';
import { shownName } from '../../../../src/apps/kit.js';
import { btn, esc, heading, icon } from '../../parts.js';
import { wire, showError } from '../shared.js';
import { openGallery } from '../backgrounds.js';
import { openContactStickerPacksSheet } from '../contact-profile/contact-stickers.js';
import { contactOptions } from '../contact-profile/profile-overview.js';
import { openBranches, openClearChat } from '../chat-tools.js';
import { openTextSize } from '../diy.js';
import { faceOf, groupDesk, openCreateGroup, openGroupMembers, watchGroup } from '../groups.js';
import { openPeek } from '../peek.js';
import { meetRecords, openMeetRecords } from './meet-records.js';
import { chatNotes, headerHandlers } from './chat-header.js';

const row = (op, title) => btn(op, title + icon('right', 16), 'lv-cardrow');
const toggle = (op, title, checked) => btn(op, title + '<i></i>', 'lv-cardrow lv-chatcheck')
    .replace('<button ', `<button role="switch" aria-checked="${!!checked}" `);
const LEVELS = [
    ['talkAmount', '说话多少', [['', '跟全局'], ['less', '少'], ['normal', '适中'], ['more', '多'], ['free', '随性']]],
    ['postAmount', '发动态多少', [['', '看性格'], ['less', '少发'], ['often', '常发'], ['free', '随性'], ['none', '不发']]],
];
/** 说话、发动态各一排五档；不认得的值当默认。 */
const levels = c => LEVELS.map(([key, title, rows]) => {
    const now = rows.some(([level]) => level && level === c[key]) ? c[key] : '';
    return `<div class="lv-levelrow"><div><b>${title}</b>${now === 'none' ? '<small>照常评论和回复</small>' : ''}</div><div class="lv-bp-seg" role="group" aria-label="${title}">`
        + rows.map(([level, text]) => `<button type="button" class="lv-btn" data-act="level:${key}-${level}" aria-pressed="${level === now}">${text}</button>`).join('') + '</div></div>';
}).join('');
const section = html => html ? '<section>' + html + '</section>' : '';

export function chatInfo(page) {
    const { el, ctx, id, life, data, ui, ctl, select, editable } = page;
    const v = ctl.view(), c = v.contact;
    const group = c.kind === 'group', brain = c.isBrain, farmer = c.isFarmer, on = writableChat(data);
    const path = 'chat/' + id;
    const back = ui.contactBack?.(path) || path;
    const refresh = () => { if (!page.gone) chatInfo(page); };
    page.refreshBody = refresh;
    const desk = on && !brain && !farmer ? groupDesk(ctx) : null;
    const tile = (op, label) => btn(op, icon('add',22) + '<span>' + label + '</span>', 'lv-chatmember');
    const options = on && !brain && !farmer && !group ? contactOptions(ctx,c) : null;
    const notes = group ? '' : chatNotes(data,v,on).join('');
    const member = m => btn(m.isBrain ? 'brain-profile' : 'go:chat/' + m.id + '/profile',
        faceOf(data,m) + '<span>' + esc(shownName(m)) + '</span>', 'lv-chatmember');
    const members = group ? c.participantIds.map(key => data.getContact(key)).filter(Boolean).map(member).join('')
        + (desk ? tile('members','加减人') : '')
        : member(c) + (desk?.people.some(p => p.id === id) ? tile('newgroup','拉个群') : '');
    const top = heading({ back, title: '聊天信息', right: '' });
    const main = (group && back !== path ? row('go:' + path, on ? '发消息' : '查看聊天') : '')
        + row('go:' + path + '/search','查找聊天内容');
    const switches = (on && !brain && !farmer && data.setPinned ? toggle('pin','置顶聊天',c.pinned) : '')
        + (on && !group && data.setPerspective ? toggle('perspective','透视',c.perspective) : '')
        + (on && !group && data.setBilingual ? toggle('bilingual','双语气泡',c.bilingual) : '');
    const extra = brain ? (data.morning ? row('go:morning/brain','今天的一页') : '')
        + (on ? [['moments/brain',esc(feedLabel(data, 'moments'))],['weibo/brain',esc(feedLabel(data, 'weibo'))],['mail','信箱'],['diary/brain','交换日记'],['schedule/brain','日程'],['chat/brain/pages','线下模式']]
            .map(([url,label]) => row('go:' + url,label)).join('') : '')
        : farmer && on ? ['moments', 'weibo'].map(app => row(`go:${app}/farmer`, esc(feedLabel(data, app)))).join('')
        : group && desk ? row('group-info','群资料') + (life ? row('watch','看他们聊') : '') : '';
    const topBefore = el.querySelector('.lv-contactpage')?.scrollTop || 0;
    el.innerHTML = top + `<div class="lv-folio lv-scroll lv-contactpage">
        ${notes ? '<div class="lv-chatnotes">' + notes + '</div>' : ''}
        <div class="lv-chatmembers">${members}</div>
        ${section(main)}${section(switches)}
        ${section(on && !brain && !group && data.setContactLevel ? levels(c) : '')}
        ${section(on && data.peek && !group && !farmer ? row('peek','查手机') : '')}
        ${section(extra)}${section(!group && meetRecords(ctx,id).length ? row('meet-records','线下记录') : '')}
        ${section(on ? row('background','聊天背景') + row('text-size','字号') + (!group && !brain ? row('stickers','表情包') : '') : '')}
        ${section((on ? select.moreHTML() : '') + (on && editable() ? row('branches','聊天分支') + row('clear-chat','清空聊天记录') : ''))}
        ${options ? '<div class="lv-contactdanger">' + options.html + '</div>' : ''}</div>`;
    el.querySelector('.lv-contactpage').scrollTop = topBefore;
    const handlers = headerHandlers(page);
    wire(el, {
        ...handlers, ...options?.handlers, ...select.moreHandlers,
        'sel-start': page.startSelection,
        pin: async () => {
            try { await data.setPinned(id,!c.pinned); refresh(); } catch (error) { showError(ctx,error); }
        },
        bilingual: async () => {
            try { await data.setBilingual(id,!c.bilingual); refresh(); } catch (error) { showError(ctx,error); }
        },
        level: async arg => {
            const [key, level] = arg.split('-');
            try { await data.setContactLevel(id,key,level); refresh(); } catch (error) { showError(ctx,error); }
        },
        perspective: async () => { await handlers.perspective(); refresh(); },
        'dismiss-token-tip': () => { handlers['dismiss-token-tip'](); refresh(); },
        members: () => openGroupMembers(ctx, id, { back: () => ui.closeSheet(), done: () => { ui.closeSheet(); refresh(); } }),
        newgroup: () => openCreateGroup(ctx, { withId: id }),
        watch: () => watchGroup(ctx,id),
        peek: () => openPeek(ctx,id),
        background: () => openGallery(ctx,'chat'),
        stickers: () => openContactStickerPacksSheet(ctx,id,{ onBack: () => ui.closeSheet(), onUpdated: refresh }),
        'meet-records': () => openMeetRecords(page, refresh),
        branches: () => openBranches(ctx,id),
        'clear-chat': () => openClearChat(ctx,id),
        'text-size': () => openTextSize(ctx),
    });
}
