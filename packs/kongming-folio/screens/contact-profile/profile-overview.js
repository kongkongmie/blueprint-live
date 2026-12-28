import { avatarBox } from '../avatar/box.js';
import { feedLabel } from '../../../../src/apps/feed-view.js';
import { chatImageSrc, shownName } from '../../../../src/apps/kit.js';
import { openNotebook } from '../notebook.js';
import { btn, esc, heading, icon, portrait } from '../../parts.js';
import { wire } from '../shared.js';
import { openPeek } from '../peek.js';
import { openContactEditSheet } from './profile-edit.js';
import { profileBond } from '../bond/profile.js';
import { canCallContact, writableChat } from '../../../../src/apps/contacts-view.js';
import { personDetails } from '../person-home.js';
import { openNickSheet } from '../nickname.js';
import { dressRow, openDress, wearOn } from '../looks/index.js';
import { openOwn } from '../own/box.js';
import { farmerProfile } from '../farmer.js';

export function openOfflineMeetSheet(ctx, contact) {
    const { ui } = ctx;
    const name = shownName(contact) || '这位好友';
    ui.sheet(
        `<h2>线下模式</h2>`
        + `<p class="lv-note">「${esc(name)}」是纯手机好友，不绑定任何酒馆正文，不会出现在正文的《手机近况》里。</p>`
        + `<p class="lv-note">想写聊天之外的故事，请从桌面的手机进入一段人生，在那里加 TA 为好友，再点「线下模式」。故事会留在手机里。</p>`
        + `<div class="lv-sheetactions">${btn('close', '知道了', 'lv-primary')}</div>`,
        { ariaLabel: '线下模式说明', wire: s => wire(s, {}) },
    );
}


export function contactOptions(ctx, c) {
    const { data, ui } = ctx;
    const again = () => { ui.closeSheet(); ui.refresh(); };
    const bond = profileBond(ctx, c, again);
    const remove = data.deleteContact && data.context?.get().lifeId != null;
    return {
        html: btn('rename-nick', '改备注', 'lv-paperbtn') + bond.html
            + (remove ? btn('erase', '删除联系人', 'lv-paperbtn lv-life-danger') : ''),
        handlers: {
            'rename-nick': () => openNickSheet(ctx, c.id, { onSaved: again }),
            relation: bond.relation,
            erase: () => openContactEditSheet(ctx, c.id, { deleting: true }),
        },
    };
}

export function contactProfile(el, ctx, id) {
    const { data, ui } = ctx, c = data.getContact(id);
    if (c?.isFarmer) { ui.navigate('chat/' + id); return farmerProfile(ctx); }
    if (!c || c.isBrain || c.kind === 'group') return ui.navigate('chat/' + id);
    const life = data.context?.get().type === 'life', on = writableChat(data);
    const again = () => { ui.closeSheet(); ui.refresh(); };
    const details = personDetails(ctx, id);
    const book = data.getNotebook?.(id) ?? {};
    const pact = data.getAgreements(id, 'active')[0];
    const posts = data.feed?.list('moments').filter(p => p.author.kind !== 'alt' && p.author.contactId === id &&
        (p.visibleTo == null || p.visibleTo === 'all' || Array.isArray(p.visibleTo) && p.visibleTo.includes('me'))) ?? [];
    const images = post => (post.images ?? []).map(i => chatImageSrc(i.src)).filter(Boolean);
    const pic = src => `<img loading="lazy" src="${esc(src)}" alt="动态配图">`;
    const samples = posts.flatMap(images).slice(0, 3).map(pic).join('');
    const from = c.personaSource === 'phone' ? '手机好友' : c.homeChat?.charName || '正文';
    const mood = c.own?.mood?.text ?? '';
    const line = (name, value) => value ? `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>` : '';
    const action = (act, label) => btn(act, label + icon('right', 16), 'lv-cardrow');
    const back = ui.contactBack?.('chat/' + id) || 'chat/' + id;
    const path = 'go:chat/' + id;
    el.innerHTML = heading({ back, title: '个人资料', right: on ? btn('options', icon('more',20), 'lv-iconbtn', '更多操作') : '' })
        + `<div class="lv-folio lv-scroll lv-contactpage">
        <header class="lv-who">${on && data.avatarBox ? btn('faces', portrait(c, '', data.getContactAvatar?.(id)), 'lv-face-open', '头像盒') : portrait(c, '', data.getContactAvatar?.(id))}
            <div><h2>${esc(shownName(c))}</h2><small>本名　${esc(c.name)}<br>地区　${esc(c.city || '未填写')}</small></div></header>
        <p class="lv-whoabout">${esc(c.signature || '还没有签名')}</p>
        <section>${on ? action('edit-profile', '备注和资料') : ''}
        ${on ? action('own:mood', `状态<span>${esc(mood || '还没写')}</span>`) + action('own:pat', '拍一拍') : ''}
        ${action('timeline', esc(feedLabel(data, 'moments')) + '<span>' + (samples || esc(posts[0]?.text || '暂无动态')) + '</span>')}
        <details><summary class="lv-cardrow">更多${icon('right',16)}</summary>
        <dl class="lv-whofacts">${on ? '' : line('状态', mood)}${line('你们', book.relation?.text)}${line('此刻', c.doing)}${line('约定', pact && [pact.text,pact.whenText].filter(Boolean).join(' · '))}${line('来源',from)}</dl>
        ${on && data.getNotebook ? action('journal:relation','关系和小本本') : ''}
        ${on && data.setContactDress ? dressRow(action) : ''}
        ${life && data.diary ? action('go:diary/' + id,'交换日记') : ''}
        ${action('go:schedule','日程')}${on && data.peek ? action('peek','查手机') : ''}
        <div data-private>${details.html}</div></details></section>
        <nav>${btn(path, on ? '发消息' : '查看聊天', 'lv-primary')}
        ${on && canCallContact(data,c) ? btn(path + '/call', '打电话','lv-paperbtn') : ''}
        ${on && (life ? data.lifeMeet : c.personaSource !== 'phone') ? btn(path + (life ? '/pages' : '/meet'),'线下','lv-paperbtn') : ''}</nav></div>`;
    wearOn(el, ctx, c);
    details.wire(el.querySelector('[data-private]'));
    wire(el, {
        faces: () => avatarBox(ctx, id, null, again),
        dress: () => openDress(ctx, id, again),
        options: () => {
            const opts = contactOptions(ctx, c);
            ui.sheet('<div class="lv-morelist">' + opts.html + '</div>', { ariaLabel: '更多操作', wire: box => wire(box, opts.handlers) });
        },
        own: key => openOwn(ctx, id, key, { onDone: ui.refresh }),
        timeline: () => ui.navigate('moments/of/' + id),
        peek: () => openPeek(ctx, id, again),
        journal: tab => openNotebook(ctx, id, tab, again),
        'edit-profile': () => openContactEditSheet(ctx, id, { onUpdated: again, onBack: again }),
    });
}
