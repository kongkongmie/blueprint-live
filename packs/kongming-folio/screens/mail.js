// 空明手札 · 信箱：没拆的在最上面，写信、拆信、看明信片；聊天「＋」里的寄信与送 TA 出门也在这里。
import { shownName } from '../../../src/apps/kit.js';
import { btn, empty, esc, go, heading, icon, portrait } from '../parts.js';
import { drawnPhoto } from '../drawn-photo.js';
import { photoActions } from './draw.js';
import { showError, wire } from './shared.js';

export const nameOf = c => shownName(c) || '已删除的联系人';
export const spaced = when => /^\d/.test(when) ? ' ' + when : when; // 中文和数字之间留一格
const dateOf = at => { const d = new Date(at); return `${d.getMonth() + 1} 月 ${d.getDate()} 日`; };
export const faceOf = (data, id, cls = '') => portrait(data.getContact(id) ?? id, cls, data.getContactAvatar?.(id) ?? '');
export const people = data => data.getContacts().filter(c => c.kind !== 'group');
const stamp = (data, letter) => `<span class="lv-stamp">${letter.from === 'me' ? portrait('me', '', data.getUserProfile?.()?.avatar ?? '') : faceOf(data, letter.contactId)}</span>`;
const postmark = at => { const d = new Date(at); return `<span class="lv-postmark" aria-hidden="true"><i>${d.getMonth() + 1}.${d.getDate()}</i></span>`; };

export const mailTools = () => btn('mail-write', icon('envelope', 23) + '寄信', 'lv-tool') + btn('mail-trip', icon('map', 23) + '送 TA 出门', 'lv-tool');

/** 信到了、TA 回来了、日记还回来了：在哪一页都提示一声；正看着那个人的聊天就不用说。 */
export function watchMail({ data, ui, isEnabled }, route) {
    if (!data.on || !ui.onLeave) return;
    ui.onLeave(data.on('arrival:landed', ({ kind, contactId }) => {
        const name = nameOf(data.getContact(contactId));
        const text = { letter: `${name}的信到了`, postcard: `收到${name}寄来的明信片`, 'trip-home': `${name}回来了`, diary: `${name}把日记还回来了` }[kind];
        if (text && isEnabled() && !(route.id === 'chat' && route.contact === contactId) && !(kind === 'diary' && route.path === 'diary/' + contactId)) ui.toast(text);
    }));
}

export function mail(el, ctx, route) {
    const { data, ui } = ctx, [, what, contactId, replyTo] = route.path.split('/');
    if (!data.mail || data.context?.get().type !== 'life') {
        el.innerHTML = heading({ title: '信箱', mode: ctx.theme.mode }) + `<div class="lv-folio lv-scroll">${empty({ title: '信箱在「我的手机」里', desc: '进入一段人生，再给里面的人写信。', actionHTML: go('home', '回主屏', 'lv-paperbtn') })}</div>`;
        ui.onRefresh(() => {});
        return wire(el, {});
    }
    if (what === 'write') return writePage(el, ctx, contactId, replyTo);
    return what ? letterPage(el, ctx, what) : boxPage(el, ctx);
}

function boxPage(el, ctx) {
    const { data, ui } = ctx;
    let starred = false;
    const nameById = id => esc(nameOf(data.getContact(id)));
    const section = (title, html) => html ? `<h2 class="lv-section-label">${title}</h2>${html}` : '';
    const kind = letter => letter.kind === 'postcard' ? `从${letter.place}寄来的明信片` : '一封信';
    const envelope = letter => btn('go:mail/' + letter.id, `<span><b>${nameById(letter.contactId)}</b><small>${esc(kind(letter))} · ${dateOf(letter.at)}到</small></span>${stamp(data, letter)}`,
        'lv-envelope', `拆开${nameOf(data.getContact(letter.contactId))}寄来的${letter.kind === 'postcard' ? '明信片' : '信'}`);
    const row = letter => btn('go:mail/' + letter.id, `${faceOf(data, letter.contactId)}<span class="lv-rowtext"><b>${letter.from === 'me' ? '寄给' : ''}${nameById(letter.contactId)}</b><small>${esc(letter.kind === 'postcard' ? `${letter.place} · ${letter.text}` : letter.text)}</small></span>
        <span class="lv-mailmeta"><time>${dateOf(letter.from === 'me' ? letter.sentAt : letter.at)}</time>${letter.starred ? icon('heart', 13) : ''}</span>`, 'lv-mailrow');
    const wayText = { out: item => `给${nameById(item.contactId)}的信，${item.when}寄到`, reply: item => `${nameById(item.contactId)}的回信，${item.when}到`, letter: item => `${nameById(item.contactId)}寄来的信，${item.when}到` };
    function paint() {
        const box = data.mail.list(), has = box.letters.some(l => l.starred);
        starred &&= has;
        const letters = starred ? box.letters.filter(l => l.starred) : box.letters;
        const blank = !box.unread.length && !box.letters.length && !box.coming.length && !box.trips.length && !box.drafts.length;
        const top = el.querySelector('.lv-scroll')?.scrollTop ?? 0;
        el.innerHTML = heading({ back: data.context?.get()?.lifeId === 'brain' ? 'chat/brain' : undefined, title: data.context?.get()?.lifeId === 'brain' ? '主脑的信箱' : '信箱', mode: ctx.theme.mode, right: ctx.isEnabled() ? btn('go:mail/write', icon('pen', 16) + '写信', 'lv-topact') : '' })
            + `<div class="lv-folio lv-scroll lv-mailbox">${blank ? empty({ title: '信箱还空着', desc: '写一封寄出去，过一阵会收到回信。', actionHTML: ctx.isEnabled() ? go('mail/write', '写第一封', 'lv-primary') : '' }) : ''}
            ${section('还没拆', box.unread.map(envelope).join(''))}
            ${section('没寄出', box.drafts.map(d => btn('go:mail/write/' + d.contactId, `${icon('edit', 17)}<span class="lv-rowtext"><b>给${nameById(d.contactId)}</b><small>${esc(d.busy ? '正在寄出…' : d.error ? '没寄成，写的都还在' : d.text)}</small></span>${icon('right', 14)}`, 'lv-mailrow')).join(''))}
            ${section('在外面', box.trips.map(t => btn('trip:' + t.contactId, `${faceOf(data, t.contactId)}<span class="lv-rowtext"><b>${nameById(t.contactId)}去了${esc(t.place)}</b><small>${esc(t.when)}回来</small></span>${icon('right', 14)}`, 'lv-mailrow')).join(''))}
            ${section('在路上', box.coming.map(item => `<p class="lv-mailway">${icon('envelope', 16)}<span>${wayText[item.type](item)}</span></p>`).join(''))}
            ${letters.length ? `<div class="lv-mailhead"><h2 class="lv-section-label">来往的信</h2>${has ? btn('starred', starred ? '看全部' : '只看收藏', 'lv-link') : ''}</div>${letters.map(row).join('')}` : ''}</div>`;
        const scroll = el.querySelector('.lv-scroll');
        if (scroll) scroll.scrollTop = top;
    }
    paint();
    ui.onRefresh(paint);
    ui.onLeave(data.on('mail:changed', paint));
    wire(el, { starred: () => { starred = !starred; paint(); }, trip: id => openDepart(ctx, id, paint) });
}

/** 称呼顶格、正文缩进、落款靠右。 */
function paper(text) {
    const lines = text.split('\n').map(line => line.trim()).filter(Boolean), last = lines.length - 1;
    return lines.map((line, i) => {
        const cls = i === 0 && /[：:]$/.test(line) ? 'lv-hail' : last > 1 && i >= last - 1 && line.length <= 14 && (i === last || lines[last].length <= 14) && !/[，。！？…~]$/.test(line) ? 'lv-sign' : '';
        return `<p${cls ? ` class="${cls}"` : ''}>${esc(line)}</p>`;
    }).join('');
}

function letterPage(el, ctx, id) {
    const { data, ui } = ctx;
    let busy = false;
    function paint() {
        const letter = data.mail.get(id);
        if (!letter) {
            el.innerHTML = heading({ back: 'mail', title: '信箱', mode: ctx.theme.mode }) + `<div class="lv-folio lv-scroll">${empty({ title: '这封信已经不在了', actionHTML: go('mail', '回信箱', 'lv-paperbtn') })}</div>`;
            return;
        }
        const contact = data.getContact(letter.contactId), name = nameOf(contact), mine = letter.from === 'me', card = letter.kind === 'postcard';
        const top = heading({ back: 'mail', title: mine ? `寄给${name}` : name, subtitle: '', right: letter.text === undefined ? '' :
            btn('star', icon('heart', 19), 'lv-iconbtn lv-mailstar' + (letter.starred ? ' lv-selected' : ''), letter.starred ? '取消收藏' : '收藏') + btn('remove', icon('bin', 18), 'lv-iconbtn', '删掉') });
        if (letter.text === undefined) {
            el.innerHTML = `${top}<div class="lv-folio lv-scroll lv-mailsealed"><div class="lv-bigenvelope${card ? ' lv-envcard' : ''}"><span class="lv-mailflap"></span>${stamp(data, letter)}${postmark(letter.at)}<p><small>${card ? esc(letter.place) + '寄来' : '寄信人'}</small><b>${esc(name)}</b></p></div>
                ${btn('open', card ? '翻过来看' : '拆开', 'lv-primary')}</div>`;
            return;
        }
        const foot = !mine && contact && ctx.isEnabled() ? go(`mail/write/${letter.contactId}/${letter.id}`, icon('pen', 15) + (card ? '写信给 TA' : '再回一封'), 'lv-primary') : '';
        const when = mine ? letter.arrivedAt ? `${dateOf(letter.sentAt)}寄出，已经到了` : `${dateOf(letter.sentAt)}寄出，还在路上` : `${dateOf(letter.at)}收到`;
        el.innerHTML = `${top}<div class="lv-folio lv-scroll lv-mailopen">${card
            ? `<article class="lv-postcard">${drawnPhoto(data.draw, { desc: letter.desc, cls: 'lv-shot', contactId: letter.contactId, place: 'postcard' })}<div>${postmark(letter.at)}<section>${letter.text.split('\n').map(line => `<p>${esc(line)}</p>`).join('')}</section><footer>${esc(name)}<small>${esc(letter.place)}</small></footer></div></article>`
            : `<article class="lv-letter"><div class="lv-lines">${paper(letter.text)}</div>${letter.enclosed ? `<aside><small>信里夹着</small>${esc(letter.enclosed)}</aside>` : ''}</article>`}
            <p class="lv-mailwhen">${when}</p>${foot}</div>`;
    }
    paint();
    ui.onRefresh(() => {});
    for (const event of ['mail:changed', 'draw:changed']) ui.onLeave(data.on(event, () => { if (!busy) paint(); }));
    const act = async job => { if (busy) return; busy = true; try { await job(); } catch (error) { showError(ctx, error); } finally { busy = false; } };
    wire(el, {
        ...photoActions(ctx),
        open: () => act(async () => { await data.mail.open(id); paint(); }),
        star: () => act(async () => { await data.mail.star(id, !data.mail.get(id)?.starred); paint(); }),
        remove: () => ui.sheet(`<h2>删掉这${data.mail.get(id)?.kind === 'postcard' ? '张明信片' : '封信'}？</h2><p>删除后无法恢复。</p><div class="lv-sheetactions">${btn('close', '留着', 'lv-paperbtn')}${btn('yes', '删掉', 'lv-primary lv-life-danger')}</div>`, {
            ariaLabel: '确认删掉', wire: (sheet, close) => wire(sheet, { yes: () => act(async () => { await data.mail.remove(id, { confirm: true }); close(); ui.navigate('mail'); }) }),
        }),
    });
}

function writePage(el, ctx, contactId, replyTo) {
    const { data, ui } = ctx, win = el.ownerDocument.defaultView;
    ui.onRefresh(() => {}); // 别冲掉正在写的字
    const contact = contactId && people(data).find(c => c.id === contactId);
    if (!contact) {
        const list = people(data);
        el.innerHTML = heading({ back: 'mail', title: '写给谁', mode: ctx.theme.mode }) + `<div class="lv-folio lv-scroll lv-mailbox">${list.length
            ? list.map(c => btn('go:mail/write/' + c.id, `${faceOf(data, c.id)}<span class="lv-rowtext"><b>${esc(nameOf(c))}</b>${c.city ? `<small>${esc(c.city)}</small>` : ''}</span>${icon('right', 14)}`, 'lv-mailrow')).join('')
            : empty({ title: '还没有收信的人', desc: '先在通讯录加一位朋友。', actionHTML: go('contacts', '打开通讯录', 'lv-paperbtn') })}</div>`;
        return wire(el, {});
    }
    const { distances, limits } = data.mail, kept = data.mail.draft(contactId);
    const answering = replyTo || kept?.replyTo;
    let distance = kept?.distance ?? data.mail.distance(contactId), gone = false, timer = null;
    // stored：上次存下的正文和距离；sent：最后一次发去存的，在路上时同一份不再发。
    const snap = draft => ({ text: draft?.text ?? '', distance: draft?.distance });
    let stored = snap(kept), sent = stored;
    el.innerHTML = `${heading({ back: answering ? 'mail/' + answering : contact.id === 'brain' ? 'chat/brain' : 'mail', title: `给${nameOf(contact)}`, right: '<span></span>' })}
        <form class="lv-mailwrite"><textarea name="text" class="lv-lines" aria-label="信的内容" maxlength="${limits.letter}" placeholder="见字如面。"></textarea>
        <footer><div class="lv-mailspans" role="radiogroup" aria-label="信要走多远">${Object.entries(distances).map(([key, d]) =>
            `<button type="button" class="lv-btn" role="radio" data-act="far:${key}"><b>${d.label}</b><small>${d.note}</small></button>`).join('')}</div>
        <p role="status"></p><div class="lv-mailsend">${btn('cancel', '先不寄了', 'lv-paperbtn')}<button type="submit" class="lv-primary">寄出</button></div></footer></form>`;
    const $ = selector => el.querySelector(selector), text = $('textarea');
    text.value = stored.text;
    const busy = () => data.mail.busy(contactId, 'letter');
    function paint(error = '') {
        if (gone) return;
        const on = busy();
        el.querySelectorAll('[role=radio]').forEach(b => { b.setAttribute('aria-checked', String(b.dataset.act === 'far:' + distance)); b.disabled = on; });
        text.readOnly = on;
        $('[type=submit]').disabled = on || !text.value.trim() || !ctx.isEnabled();
        $('[type=submit]').textContent = on ? '正在寄出…' : '寄出';
        $('[data-act=cancel]').hidden = !on;
        const { reach, back } = data.mail.estimate(contactId, distance);
        const status = $('[role=status]');
        status.textContent = on ? '正在寄出，可以离开这一页。' : error || (ctx.isEnabled() ? `大概${spaced(reach)}寄到，回信${spaced(back)}到。` : '蓝图 Live 已关闭，开启后再寄。');
        status.toggleAttribute('data-error', !on && !!error);
    }
    const save = async () => {
        win.clearTimeout(timer);
        const now = { text: text.value, distance };
        if (busy() || (now.text === sent.text && (!now.text || sent.distance === now.distance))) return;
        sent = now;
        try {
            await data.mail.saveDraft(contactId, { ...now, replyTo: answering });
            stored = now;
        } catch (error) {
            if (sent === now) sent = stored;
            if (!gone) showError(ctx, error);
        }
    };
    paint(kept?.error);
    ui.onLeave(data.on('mail:changed', event => {
        if (event.contactId !== contactId || busy()) return;
        // 从别处回来时正在寄：寄完了就回信箱。
        if (text.readOnly && !data.mail.draft(contactId) && !gone) return ui.navigate('mail');
        paint(data.mail.draft(contactId)?.error);
    }));
    ui.onLeave(() => { if (!text.readOnly) void save(); gone = true; win.clearTimeout(timer); });
    wire(el, { far: key => { distance = key; paint(); void save(); }, cancel: () => data.mail.cancel(contactId, 'letter') }, {
        input: () => { paint(); win.clearTimeout(timer); timer = win.setTimeout(save, 800); },
        submit: async () => {
            if (busy() || !text.value.trim()) return;
            win.clearTimeout(timer);
            try {
                const sending = data.mail.send(contactId, { text: text.value, distance, replyTo: answering });
                paint();
                const { reach } = await sending;
                ui.toast(`寄出了，大概${spaced(reach)}到`);
                if (!gone) { gone = true; ui.navigate('mail'); }
            } catch (error) {
                stored = sent = snap(data.mail.draft(contactId)); // 寄的时候可能已经改过草稿
                if (gone) showError(ctx, error); else paint(error?.message);
            }
        },
    });
}

/** 送 TA 出门；已经在外面时，看去了哪、叫 TA 回来。 */
export function openDepart(ctx, contactId, done = () => {}) {
    const { data, ui } = ctx, name = nameOf(data.getContact(contactId)), trip = data.mail.trip(contactId);
    if (trip) {
        const bag = trip.items.length ? `<p class="lv-note">包里带着${esc(trip.items.join('、'))}</p>` : '';
        ui.sheet(`<h2>${esc(name)}去了${esc(trip.place)}</h2><p>${esc(trip.when)}回来，路上会寄明信片。</p>${bag}<div class="lv-sheetactions">${btn('home', '叫 TA 提前回来', 'lv-paperbtn')}${btn('close', '知道了', 'lv-primary')}</div>`, {
            ariaLabel: '出门在外', wire: (sheet, close) => wire(sheet, { home: async (_, button) => {
                button.disabled = true;
                try { await data.mail.callHome(contactId); close(); done(); } catch (error) { button.disabled = false; showError(ctx, error); }
            } }),
        });
        return;
    }
    const { limits, spans } = data.mail, kept = data.mail.draft(contactId, 'trip');
    const items = [...(kept?.items ?? [])];
    let span = kept?.span ?? 'day';
    ui.sheet(`<h2>送${esc(name)}出门</h2><form class="lv-depart"><label class="lv-field">想让 TA 去哪<input name="wish" maxlength="${limits.wish}" value="${esc(kept?.wish ?? '')}" placeholder="空着就由 TA 自己定"></label>
        <div class="lv-field"><span>往包里放点什么</span><div class="lv-bag"></div><div class="lv-inlineform"><input name="thing" maxlength="${limits.item}" aria-label="要带的东西" placeholder="比如一把伞"><button type="button" class="lv-btn lv-paperbtn" data-act="add">放进去</button></div></div>
        <div class="lv-mailspans" role="radiogroup" aria-label="去多久">${Object.entries(spans).map(([key, s]) => `<button type="button" class="lv-btn" role="radio" data-act="span:${key}"><b>${s.label}</b><small>${s.cards} 张明信片</small></button>`).join('')}</div>
        <p class="lv-departnote" role="status"></p><div class="lv-sheetactions">${btn('stop', '再想想', 'lv-paperbtn')}<button type="submit" class="lv-primary">送 TA 出门</button></div></form>`, {
        ariaLabel: `送${name}出门`, wire: (sheet, close) => {
            const $ = selector => sheet.querySelector(selector), form = $('form'), busy = () => data.mail.busy(contactId, 'trip');
            function paint(error = '') {
                const on = busy();
                $('.lv-bag').innerHTML = items.map((item, i) => `<button type="button" class="lv-btn" data-act="drop:${i}" aria-label="拿出${esc(item)}">${esc(item)}${icon('close', 11)}</button>`).join('');
                sheet.querySelectorAll('[role=radio]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.act === 'span:' + span)));
                for (const node of form.querySelectorAll('input,button:not([data-act=stop])')) node.disabled = on;
                if (!on && items.length >= limits.items) form.elements.thing.disabled = $('[data-act=add]').disabled = true;
                $('[type=submit]').textContent = on ? '正在准备…' : '送 TA 出门';
                $('[role=status]').textContent = on ? '' : error;
                $('[role=status]').toggleAttribute('data-error', !!error);
            }
            const add = () => {
                const input = form.elements.thing, value = input.value.replace(/[、，,]+$/, '').trim();
                if (value && items.length < limits.items && !items.includes(value)) items.push(value);
                input.value = '';
                paint();
                input.focus();
            };
            paint(kept?.error);
            $('[name=thing]').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add(); } };
            wire(sheet, {
                add, drop: i => { items.splice(+i, 1); paint(); }, span: key => { span = key; paint(); },
                stop: () => { if (busy()) data.mail.cancel(contactId, 'trip'); else close(); },
            }, { submit: async () => {
                if (busy()) return;
                if (form.elements.thing.value.trim()) add();
                const going = data.mail.depart(contactId, { wish: form.elements.wish.value, items, span });
                paint();
                try {
                    const { place } = await going;
                    if (sheet.isConnected) close();
                    ui.toast(`${name}出门了，去${place}`);
                    done();
                } catch (error) { if (sheet.isConnected) paint(error?.message); else showError(ctx, error); }
            } });
        },
    });
}
