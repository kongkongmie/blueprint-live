// TA 的手机 · 点开一个 App。五种版式：对话、条目、便笺、照片、时间线，专属 App 也落在其中一种。
import { fakePhoto } from '../../fake-photo.js';
import { btn, esc, icon } from '../../parts.js';

const nothing = text => `<p class="lv-peek-empty">${text}</p>`;
const fresh = (phone, row) => (phone.visits > 1 && row.visit === phone.visits ? '<i class="lv-peek-new" aria-label="新的"></i>' : '');
const face = name => `<i class="lv-peek-face">${esc(Array.from(name || '你')[0])}</i>`;
const picture = (desc, draw) => {
    const src = draw?.available ? draw.of(desc).src : '';
    return src ? `<img alt="" loading="lazy" src="${esc(src)}">` : fakePhoto({ desc }).replace(/<figcaption>[\s\S]*<\/figcaption>/, '');
};
export { picture };

/** 会话列表。你们俩的那个永远在最上面，内容是真的。 */
function threads(phone) {
    const last = phone.messages.at(-1), half = phone.draft && !phone.draft.sent;
    const line = (act, name, preview, time, more = '') => btn(act, `${face(name)}<span><b>${esc(name)}</b><small>${preview}</small></span>${time ? `<time>${esc(time)}</time>` : ''}${more}`, 'lv-peek-line');
    return line('mine', phone.remark.text || '你', half ? `<em>[草稿]</em> ${esc(phone.draft.text)}` : esc(last?.text ?? '还没说过话'), last?.time)
        + phone.pages.messages.rows.map(row => line('thread:' + row.id, row.name, `${esc(row.lines.at(-1).from === row.name ? '' : row.lines.at(-1).from + '：')}${esc(row.lines.at(-1).text)}`, '',
            row.unread ? `<em class="lv-peek-count" aria-label="${row.unread} 条未读">${row.unread}</em>` : fresh(phone, row))).join('');
}

/** 每一条都能点：拿去问 TA、记入剧情，便笺底下还能添一行。 */
const item = (row, cls, inner) => btn('item:' + row.id, inner, cls);
const FORMS = {
    messages: threads,
    list: (phone, rows) => rows.map(row => item(row, 'lv-peek-row', `<span><b>${esc(row.text)}</b>${row.note ? `<small>${esc(row.note)}</small>` : ''}</span><time>${esc(row.time)}</time>${fresh(phone, row)}`)).join(''),
    notes: (phone, rows) => rows.map(row => item(row, 'lv-peek-note' + (row.done ? ' lv-done' : ''), `${fresh(phone, row)}${row.title ? `<b>${esc(row.title)}</b>` : ''}<p>${esc(row.text)}</p>`
        + (row.adds ?? []).map(add => `<p class="${add.by === 'me' ? 'lv-peek-hand' : ''}">${esc(add.text)}${add.by === 'me' ? '<small>你添的</small>' : ''}</p>`).join(''))).join(''),
    photos: (phone, rows, { draw, hidden }) => {
        const shown = rows.filter(row => !!row.hidden === hidden), count = rows.filter(row => row.hidden).length;
        return (!hidden && count ? btn('hidden', `${icon('lock', 18)}<span><b>隐藏相册</b><small>${count} 张</small></span>${icon('right', 14)}`, 'lv-peek-line') : '')
            + (shown.length ? `<div class="lv-peek-photos">${shown.map(row => item(row, 'lv-peek-shot', `${picture(row.desc, draw)}<small>${esc(row.time)}</small>${fresh(phone, row)}`)).join('')}</div>` : nothing('这里没有照片'));
    },
    timeline: (phone, rows) => `<div class="lv-peek-timeline">${rows.map(row => item(row, 'lv-peek-moment', `<time>${esc(row.time)}</time><span><b>${esc(row.text)}</b>${row.place ? `<small>${esc(row.place)}</small>` : ''}</span>${fresh(phone, row)}`)).join('')}</div>`,
};

export function appPage(phone, app, options) {
    const page = phone.pages[app.key];
    if (!page) return nothing('那时候没点开过这里');
    return page.rows.length || app.key === 'messages' ? FORMS[app.form](phone, page.rows, options) : nothing('空空的');
}

const bubble = ({ ref, mine, name, text, note }) => `<div class="lv-peek-bubble${mine ? ' lv-outgoing' : ''}">${face(name)}<div>${ref ? btn('item:' + ref, esc(text)) : `<p>${esc(text)}</p>`}${note ? `<small>${note}</small>` : ''}</div></div>`;

export function threadPage(row, owner, shown = owner) {
    const group = new Set(row.lines.filter(line => line.from !== owner).map(line => line.from)).size > 1;
    return row.lines.map(line => bubble({ ref: line.id, mine: [owner, '我', 'TA'].includes(line.from), name: [owner, 'TA'].includes(line.from) ? shown : line.from, text: line.text, note: group && line.from !== owner ? esc(line.from) : '' })).join('');
}

/** 从 TA 那边看你们俩：TA 的话在右边。没发的话躺在输入框里。 */
export function minePage(phone, owner) {
    const { draft, remark, readOnly } = phone, half = draft && !draft.sent;
    const rows = phone.messages.map(msg => bubble({ mine: !msg.mine, name: msg.mine ? remark.text : owner, text: msg.text, note: msg.byUser ? '这句是你替 TA 发的' : '' })).join('') || nothing('你们还没在手机上说过话');
    const act = (op, glyph, title, note) => btn(op, `${icon(glyph, 20)}<span><b>${title}</b><small>${note}</small></span>${icon('right', 14)}`, 'lv-peek-act');
    return { body: rows, foot: `<div class="lv-peek-input"><p>${half ? esc(draft.text) + '<i class="lv-peek-caret"></i>' : '<span>没有写到一半的话</span>'}</p>${icon('send', 17)}</div>`
        + (readOnly ? '' : `<div class="lv-peek-hands"><p>动过的地方，TA 会看见。</p>${half ? act('send-draft', 'send', '替 TA 发出去', '真的会出现在你们的聊天里') : ''}
            ${act('ask-remark', 'pen', '改掉给你的备注', 'TA 下次打开就会看见')}${half ? act('ask:draft', 'hand', '拿去问 TA', '截下来，放进你的输入框') : ''}</div>`) };
}

export function mineTitle({ remark }) {
    const { text, by, was } = remark;
    return { title: text || '你', note: by === 'me' ? 'TA 给你的备注，刚被你改过' : was ? `TA 给你的备注，${was.by === 'me' ? '你改成' : '以前是'}「${was.text}」` + (was.by === 'me' ? '，又被改了' : '') : 'TA 给你的备注' };
}

/** 微博不用另外生成：直接是 TA 发过的那些，和登录着的小号。 */
export function weiboPage(feed, id, owner, alt) {
    const list = posts => posts.map(p => `<article class="lv-peek-note"><p>${esc([p.text, p.topic].filter(Boolean).join(' ') || p.images?.[0]?.desc || '转发微博')}</p></article>`).join('') || nothing('还没发过微博');
    const account = feed.alts.of(id);
    if (alt) return account ? `<p class="lv-peek-bio">${esc(account.bio || '没写简介')}${account.history.length ? `<br>曾用名　${esc(account.history.join('、'))}` : ''}</p>${list(account.posts)}` : nothing('这个号已经退出登录');
    return (account ? btn('alt', `${face(account.handle)}<span><b>@${esc(account.handle)}</b><small>也登录着</small></span>${icon('right', 14)}`, 'lv-peek-line') : '')
        + list(feed.list('weibo').filter(p => p.author.kind === 'contact' && p.author.contactId === id).slice(0, 20));
}
