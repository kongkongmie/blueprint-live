import { shownName } from '../../../../src/apps/kit.js';
import { openNotebook } from '../notebook.js';
import { btn, esc, icon, portrait } from '../../parts.js';
import { wire } from '../shared.js';
import { openPeek } from '../peek.js';
import { openContactEditSheet } from './profile-edit.js';
import { profileBond } from '../bond/profile.js';
import { nickBlock } from '../nickname.js';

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

export function openContactProfileSheet(ctx, contactId, { onUpdated } = {}) {
    const { data, ui } = ctx, c = data.getContact(contactId);
    if (!c) return;
    const again = () => openContactProfileSheet(ctx, contactId, { onUpdated });
    const on = ctx.isEnabled(), life = data.context?.get().type === 'life';
    const bond = profileBond(ctx, c, again);
    const book = data.getNotebook?.(contactId) ?? {};
    const pact = data.getAgreements(contactId, 'active')[0];
    const post = data.feed?.list('moments').find(p => p.author.kind === 'contact' && p.author.contactId === contactId);
    const from = c.isBrain ? '主脑' : c.personaSource === 'phone' ? (life ? '' : '纯手机好友') : `来自${c.homeChat?.charName ? `《${c.homeChat.charName}》` : '正文'}`;
    const head = nickBlock(ctx, c, { extra: [from, c.city], onSaved: () => onUpdated?.() });
    const line = (name, text, act = '') => (text ? `<div><dt>${name}</dt><dd>${esc(text)}</dd>${act}</div>` : '');
    const about = String(c.signature || (c.personaCard ?? '').replace(/\s+/g, ' ').trim()).slice(0, 90);
    const actions = [
        [data.peek && on && !c.isBrain, 'peek', 'phone', '查手机'],
        [life && data.lifeMeet && on && !c.isBrain, `go:chat/${contactId}/pages`, 'meet', '线下模式'],
        [life && data.diary && !c.isBrain, `go:diary/${contactId}`, 'book', '交换日记'],
        [!c.isBrain, 'go:schedule', 'schedule', '日程'],
    ].filter(([show]) => show);
    ui.sheet(`<header class="lv-who">${portrait(c, '', data.getContactAvatar?.(contactId) ?? '')}${head.html}</header>
        ${about ? `<p class="lv-whoabout">${esc(about)}${about.length === 90 ? '…' : ''}</p>` : ''}
        ${actions.length ? `<nav class="lv-whoacts" aria-label="和 TA">${actions.map(([, act, glyph, name]) => btn(act, `${icon(glyph, 22)}<span>${name}</span>`)).join('')}</nav>` : ''}
        <dl class="lv-whofacts">${line('你们', book.relation?.text || (c.isBrain ? '' : '还没写。聊久了，TA 会自己记下'), !c.isBrain && on && data.getNotebook ? btn('journal:relation', '改', 'lv-link', '改你们的关系') : '')}${line('此刻', c.doing)}${line('约定', pact && [pact.text, pact.whenText].filter(Boolean).join(' · '))}${line('朋友圈', post?.text)}</dl>
        ${bond.html}<div class="lv-sheetactions">${btn('edit-profile', '编辑档案', 'lv-paperbtn')}${btn('close', '关闭', 'lv-link')}</div>`, {
        ariaLabel: `${shownName(c)}的资料`,
        wire: sheet => wire(sheet, {
            ...head.handlers,
            relation: bond.relation,
            peek: () => openPeek(ctx, contactId, again),
            journal: tab => openNotebook(ctx, contactId, tab, again),
            'edit-profile': () => openContactEditSheet(ctx, contactId, { onUpdated, onBack: again }),
        }),
    });
}
