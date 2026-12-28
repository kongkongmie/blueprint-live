// TA 的手机 · 点开一个 App。五种版式：对话、条目、便笺、照片、时间线，专属 App 也落在其中一种。
import { fakePhoto } from '../../fake-photo.js';
import { btn, esc, icon, messageBubble, portrait, timeSeparator } from '../../parts.js';

import { groupMessages } from '../../../../src/apps/chat-controller/message-list.js';

const nothing = text => `<p class="lv-peek-empty">${text}</p>`;
const fresh = (phone, row) => (phone.visits > 1 && row.visit === phone.visits ? '<i class="lv-peek-new" aria-label="新的"></i>' : '');
const face = name => `<i class="lv-peek-face">${esc(Array.from(name || '你')[0])}</i>`;
const picture = (desc, draw) => {
    const src = draw?.available ? draw.of(desc).src : '';
    return src ? `<img alt="" loading="lazy" src="${esc(src)}">` : fakePhoto({ desc }).replace(/<figcaption>[\s\S]*<\/figcaption>/, '');
};
export { picture };

/** 会话列表。你们俩的那个永远在最上面，内容是真的。 */
function threads(phone, rows, { userFace }) {
    const last = phone.messages.at(-1), half = phone.draft && !phone.draft.sent;
    const line = (act, name, preview, time, more = '') => btn(act, `${act === 'mine' && userFace || face(name)}<span><b>${esc(name)}</b><small>${preview}</small></span>${time ? `<time>${esc(time)}</time>` : ''}${more}`, 'lv-peek-line');
    return line('mine', phone.remark.text || '你', half ? `<em>[草稿]</em> ${esc(phone.draft.text)}` : esc(last?.text ?? '还没说过话'), last?.time)
        + phone.pages.messages.rows.map(row => line('thread:' + row.id, row.name, `${esc(row.lines.at(-1).from === row.name ? '' : row.lines.at(-1).from + '：')}${esc(row.lines.at(-1).text)}`, '',
            row.unread ? `<em class="lv-peek-count" aria-label="${row.unread} 条未读">${row.unread}</em>` : fresh(phone, row))).join('');
}

/** 每一条都能点：拿去问 TA、记入剧情，便笺底下还能添一行。 */
const item = (row, cls, inner) => btn('item:' + row.id, inner, cls);
const memos = (phone, rows) => rows.map(row => '<section class="lv-peek-memo">' + item(row, 'lv-peek-note' + (row.done ? ' lv-done' : ''), `${fresh(phone, row)}${row.title ? `<b>${esc(row.title)}</b>` : ''}<p>${esc(row.text)}</p>`
    + (row.adds ?? []).map(add => `<p class="${add.by === 'me' ? 'lv-peek-hand' : ''}">${esc(add.text)}${add.by === 'me' ? '<small>你添的</small>' : ''}</p>`).join('')) + (phone.readOnly ? '' : btn('ask-line:' + row.id, icon('pen', 14) + '添一行', 'lv-peek-append')) + '</section>').join('');
const FORMS = {
    messages: threads,
    ledger: (phone, rows) => rows.map(row => item(row, 'lv-peek-row lv-peek-bill', `${icon('wallet', 20)}<span><b>${esc(row.text)}</b><small>${esc(row.place || row.note)}</small></span><time>${esc(row.time)}</time>`)).join(''),
    list: (phone, rows, { app }) => rows.map(row => item(row, 'lv-peek-row', `${icon(/搜索|浏览/.test(app.name) ? 'search' : 'archive', 16)}<span><b>${esc(row.text)}</b>${row.note ? `<small>${esc(row.note)}</small>` : ''}</span><time>${esc(row.time)}</time>${fresh(phone, row)}`)).join(''),
    notes: (phone, all, { secret }) => {
        const rows = all.filter(row => !!row.secret === !!secret);
        return rows.length ? memos(phone, rows) : nothing('这一本还空着');
    },
    photos: (phone, rows, { draw, hidden }) => {
        const shown = rows.filter(row => !!row.hidden === hidden), count = rows.filter(row => row.hidden).length;
        return (!hidden && count ? btn('hidden', `${icon('lock', 18)}<span><b>隐藏相册</b><small>${count} 张</small></span>${icon('right', 14)}`, 'lv-peek-line') : '')
            + (shown.length ? `<div class="lv-peek-photos">${shown.map(row => item(row, 'lv-peek-shot', `${picture(row.desc, draw)}<small>${esc(row.time)}</small>${fresh(phone, row)}`)).join('')}</div>` : nothing('这里没有照片'));
    },
    timeline: (phone, rows) => `<div class="lv-peek-timeline">${rows.map(row => item(row, 'lv-peek-moment', `<time>${esc(row.time)}</time><span><b>${esc(row.text)}</b>${row.place ? `<small>${esc(row.place)}</small>` : ''}</span>${fresh(phone, row)}`)).join('')}</div>`,
};

/** 备忘录顶上的两个签：平常那本，和藏起来的那本。 */
export const bookTabs = secret => `<nav class="lv-peek-books" role="tablist" aria-label="备忘录">${[['plain', '备忘录', !secret], ['secret', icon('lock', 14) + '辱追备忘录', secret]]
    .map(([key, name, on]) => `<button type="button" role="tab" aria-selected="${on}" data-act="book:${key}">${name}</button>`).join('')}</nav>`;

export function appPage(phone, app, options) {
    const page = phone.pages[app.key];
    if (!page) return nothing('那时候没点开过这里');
    return page.rows.length || app.key === 'messages' || options.secret ? FORMS[/账|消费|钱包/.test(app.name) && ['timeline','list'].includes(app.form) ? 'ledger' : app.form](phone, page.rows, { ...options, app }) : nothing('空空的');
}

const bubble = ({ ref, mine, name, text, note, ownerFace }) => `<div class="lv-peek-bubble${mine ? ' lv-outgoing' : ''}">${mine && ownerFace || face(name)}<div>${ref ? btn('item:' + ref, esc(text)) : `<p>${esc(text)}</p>`}${note ? `<small>${note}</small>` : ''}</div></div>`;

export function threadPage(row, owner, shown = owner, ownerFace) {
    const group = new Set(row.lines.filter(line => line.from !== owner).map(line => line.from)).size > 1;
    return row.lines.map(line => bubble({ ownerFace, ref: line.id, mine: [owner, '我', 'TA'].includes(line.from), name: [owner, 'TA'].includes(line.from) ? shown : line.from, text: line.text, note: group && line.from !== owner ? esc(line.from) : '' })).join('');
}

/** 从 TA 那边看你们俩：TA 的话在右边。没发的话躺在输入框里。 */
export function minePage(phone, { contact, userAvatar, contactAvatar, draw, resolveSticker }) {
    const { draft, remark, readOnly } = phone, half = draft && !draft.sent;
    const messages = phone.messages.map(({ msg, mine, time, quote }) => ({
        ...msg, quote,
        ...(msg.kind === 'sticker' && { resolvedSticker: resolveSticker?.(msg, contact.id) }),
        from: mine ? 'peer' : 'me', speaker: mine ? remark.text : contact.name, displayTime: time,
    }));
    const byId = new Map(messages.map(msg => [msg.id, msg]));
    const context = {
        readOnly: true, mineFace: portrait(contact, '', contactAvatar),
        peerFace: portrait('me', '', userAvatar),
        draw: draw?.available && { available: true, of: desc => ({ src: draw.of(desc).src }) },
    };
    const rows = groupMessages(messages).map(item => {
        if (!item.msg) return timeSeparator(item.label);
        const quoted = byId.get(item.msg.quoteId);
        const quote = item.msg.quote;
        // 共用卡片内的链接、引用和图片只展示内容，不能把动作传回自己的聊天。
        return messageBubble({ ...item, quote, quoteFrom: quoted?.speaker, quoteGone: item.msg.quoteId && !quote }, context)
            .replace(/<button[^>]* class="([^"]*)"[^>]*>/g, '<span class="$1">').replaceAll('</button>', '</span>');
    }).join('') || nothing('你们还没在手机上说过话');
    const send = half && !readOnly ? btn('confirm-send', icon('send', 19), 'lv-peek-send', '替 TA 发送草稿') : '';
    return { body: rows, foot: half ? `<div class="lv-peek-input"><p>${esc(draft.text)}${send ? '<i class="lv-peek-caret"></i>' : ''}</p>${send}</div>` : '' };
}

export function mineTitle({ remark }) {
    return { title: remark.text || '你', note: remark.by === 'me' ? '你改过的备注' : '' };
}

/** 微博不用另外生成：直接是 TA 发过的那些，和登录着的小号。 */
export function weiboPage(feed, id, owner, alt) {
    const list = posts => posts.map(p => `<article class="lv-peek-note"><p>${esc([p.text, p.topic].filter(Boolean).join(' ') || p.images?.[0]?.desc || '转发了一条')}</p></article>`).join('') || nothing('还没发过帖');
    const account = feed.alts.of(id);
    if (alt) return account ? `<p class="lv-peek-bio">${esc(account.bio || '没写简介')}${account.history.length ? `<br>曾用名　${esc(account.history.join('、'))}` : ''}</p>${list(account.posts)}` : nothing('这个号已经退出登录');
    return (account ? btn('alt', `${face(account.handle)}<span><b>@${esc(account.handle)}</b><small>也登录着</small></span>${icon('right', 14)}`, 'lv-peek-line') : '')
        + list(feed.list('weibo').filter(p => p.author.kind === 'contact' && p.author.contactId === id).slice(0, 20));
}
