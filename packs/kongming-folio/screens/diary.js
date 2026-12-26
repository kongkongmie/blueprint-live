// 空明手札 · 交换日记：左边我写的、右边 TA 写的，手机上一页一屏左右翻；TA 的批注写在纸边，挨着那一句。
import { btn, empty, esc, go, heading, icon } from '../parts.js';
import { faceOf, nameOf, people, spaced } from './mail.js';
import { showError, wire } from './shared.js';

const WEEK = '日一二三四五六';
const dateOf = (at, week = true) => { const d = new Date(at); return `${d.getMonth() + 1} 月 ${d.getDate()} 日${week ? ` 周${WEEK[d.getDay()]}` : ''}`; };
const back = when => when === '马上就到' ? '马上就还回来' : `大概${spaced(when)}还回来`;

export function diary(el, ctx, route) {
    const { data, ui } = ctx, [, contactId, what] = route.path.split('/');
    if (!data.diary || data.context?.get().type !== 'life') {
        el.innerHTML = heading({ title: '日记', mode: ctx.theme.mode }) + `<div class="lv-folio lv-scroll">${empty({ title: '日记在「我的手机」里', desc: '进入一段人生，再和里面的人交换。', actionHTML: go('home', '回主屏', 'lv-paperbtn') })}</div>`;
        ui.onRefresh(() => {});
        return wire(el, {});
    }
    const contact = contactId && people(data).find(c => c.id === contactId);
    if (!contact) return shelf(el, ctx);
    return what === 'write' && !data.diary.get(contactId).away ? writePage(el, ctx, contact) : bookPage(el, ctx, contact);
}

function shelf(el, ctx) {
    const { data, ui } = ctx;
    const state = b => b.busy ? '正在交给 TA…' : b.unread ? '还回来了，翻开看看' : b.away ? `在 TA 那里，${back(b.when)}` : b.error ? '没交成，写的都还在' : b.draft ? '写到一半' : b.count ? `写了 ${b.count} 页` : '还没开始写';
    function paint() {
        const books = data.diary.books();
        el.innerHTML = heading({ title: '日记', mode: ctx.theme.mode }) + `<div class="lv-folio lv-scroll lv-mailbox">${books.length
            ? books.map(b => btn(`go:diary/${b.contactId}`, `${faceOf(data, b.contactId)}<span class="lv-rowtext"><b>和${esc(nameOf(data.getContact(b.contactId)))}</b><small>${esc(state(b))}</small></span>${b.unread ? '<i class="lv-diarydot" aria-hidden="true"></i>' : icon('right', 14)}`, 'lv-mailrow')).join('')
            : empty({ title: '还没有一起写的人', desc: '先在通讯录加一位朋友。', actionHTML: go('contacts', '打开通讯录', 'lv-paperbtn') })}</div>`;
    }
    paint();
    ui.onRefresh(paint);
    ui.onLeave(data.on('diary:changed', paint));
    wire(el, {});
}

const head = (who, at, page) => `<header><b>${dateOf(at)}</b><span>${[page.mood, page.weather].filter(Boolean).map(esc).join(' · ')}</span><i>${esc(who)}</i></header>`;
const margin = part => part.notes ? part.notes.map(note => `<span class="lv-marginnote" role="note">${esc(note)}</span>`).join('') + `<u>${esc(part.text)}</u>` : esc(part.text);

function myLeaf(page) {
    const noted = page.lines.some(parts => parts.some(part => part.notes));
    return `<article class="lv-leaf${noted ? ' lv-noted' : ''}">${head('我', page.handedAt, page)}<div class="lv-lines">${page.lines.map(parts => `<p>${parts.map(margin).join('')}</p>`).join('')}</div>
        ${page.tail.length ? `<ul class="lv-tailnotes">${page.tail.map(note => `<li>${note.quote ? `<small>「${esc(note.quote)}」</small>` : ''}${esc(note.text)}</li>`).join('')}</ul>` : ''}</article>`;
}
const theirLeaf = (page, name) => `<article class="lv-leaf">${head(name, page.handedAt, page.reply)}<div class="lv-lines">${page.reply.text.split('\n').map(line => `<p>${esc(line)}</p>`).join('')}</div></article>`;
const quietLeaf = (title, note, action = '') => `<article class="lv-leaf lv-quiet"><div><h2>${title}</h2>${note ? `<p>${esc(note)}</p>` : ''}${action}</div></article>`;

function bookPage(el, ctx, contact) {
    const { data, ui } = ctx, id = contact.id, name = nameOf(contact);
    let at = null, leaves = [], pages = [];
    const spread = () => el.querySelector('.lv-spread');
    const width = () => spread()?.firstElementChild?.getBoundingClientRect().width || 1;
    const seen = () => { const s = spread(), scale = s.getBoundingClientRect().width / (s.offsetWidth || 1) || 1; return Math.round(s.scrollLeft * scale / width()); };
    /** 一屏放得下几页：宽屏两页摊开。 */
    const across = () => Math.max(1, Math.round((spread()?.getBoundingClientRect().width ?? 1) / width()));
    function mark() {
        const leaf = leaves[at], two = across() > 1;
        el.querySelector('.lv-diarynav p').textContent = leaf.page ? `${dateOf(leaf.page.handedAt, false)}${two ? '' : ` · ${leaf.mine ? '我' : name}`}` : '新的一页';
        el.querySelector('[data-act=prev]').disabled = at <= 0;
        el.querySelector('[data-act=next]').disabled = at + across() >= leaves.length;
        const bin = el.querySelector('[data-act=remove]');
        bin.hidden = !leaf.page?.backAt || !ctx.isEnabled();
    }
    function turn(to, smooth) {
        const step = across();
        at = Math.max(0, Math.min(leaves.length - 1, to));
        if (step > 1) at -= at % 2;
        const s = spread(), target = s.children[at];
        s.scrollTo?.({ left: target.offsetLeft - s.firstElementChild.offsetLeft, behavior: smooth ? 'smooth' : 'instant' });
        mark();
    }
    function paint() {
        const book = data.diary.get(id), on = ctx.isEnabled(), first = at === null, atEnd = !first && at >= leaves.length - 2;
        const count = pages.length;
        pages = book.pages;
        leaves = pages.flatMap(page => [
            { page, mine: true, html: myLeaf(page) },
            { page, html: page.backAt ? theirLeaf(page, name) : quietLeaf(`在${esc(name)}那里`, book.when ? `${back(book.when)}。` : '') },
        ]);
        if (!book.away) leaves.push({ html: book.busy ? quietLeaf('正在交给 TA…', '离开这页也不要紧。') : quietLeaf(book.draft ? '写到一半' : pages.length ? '新的一页' : '第一页还空着',
            book.draft?.error ? '上次没交成功，写的内容还在。' : pages.length || book.draft ? '' : `写完交给${name}，明早还回来。`,
            on ? go(`diary/${id}/write`, icon('pen', 15) + (book.draft ? '接着写' : '开始写'), 'lv-primary') : '') });
        const tops = [...el.querySelectorAll('.lv-leaf')].map(leaf => leaf.scrollTop);
        el.innerHTML = `${heading({ back: id === 'brain' ? 'chat/brain' : 'diary', title: `和${name}的日记`, right: btn('remove', icon('bin', 18), 'lv-iconbtn', '撕掉这一页') })}
            <div class="lv-diary"><div class="lv-spread">${leaves.map(leaf => leaf.html).join('')}${leaves.length % 2 ? '<article class="lv-leaf lv-blankleaf" aria-hidden="true"></article>' : ''}</div>
            <nav class="lv-diarynav" aria-label="翻页">${btn('prev', icon('back', 18), 'lv-iconbtn', '上一页')}<p aria-live="polite"></p>${btn('next', icon('arrow', 18), 'lv-iconbtn', '下一页')}</nav></div>`;
        const fresh = pages.findIndex(page => page.fresh);
        // 刚还回来的翻到批注那页；没有就停在最后。
        turn(first || (fresh >= 0 && (atEnd || pages.length !== count)) ? fresh >= 0 ? fresh * 2 : leaves.length - 1 : at);
        el.querySelectorAll('.lv-leaf').forEach((leaf, i) => { if (tops[i]) leaf.scrollTop = tops[i]; });
        spread().onscroll = () => { if (!spread()) return; const now = seen(); if (now !== at && leaves[now]) { at = now; mark(); } };
        if (fresh >= 0) void data.diary.read(id).catch(error => showError(ctx, error));
    }
    paint();
    ui.onRefresh(paint);
    ui.onLeave(data.on('diary:changed', event => { if (event.contactId === id && el.isConnected !== false) paint(); }));
    wire(el, {
        prev: () => turn(at - across(), true), next: () => turn(at + across(), true),
        remove: () => {
            const page = leaves[at]?.page;
            if (!page?.backAt) return;
            ui.sheet(`<h2>撕掉 ${dateOf(page.handedAt, false)}这一页？</h2><p>两个人写的都会删除，无法恢复。</p><div class="lv-sheetactions">${btn('close', '留着', 'lv-paperbtn')}${btn('yes', '撕掉', 'lv-primary lv-life-danger')}</div>`, {
                ariaLabel: '确认撕掉', wire: (sheet, close) => wire(sheet, { yes: async (_, button) => {
                    button.disabled = true;
                    try { await data.diary.remove(id, page.id, { confirm: true }); close(); } catch (error) { button.disabled = false; showError(ctx, error); }
                } }),
            });
        },
    });
}

function writePage(el, ctx, contact) {
    const { data, ui } = ctx, win = el.ownerDocument.defaultView, id = contact.id, name = nameOf(contact), { limits } = data.diary;
    ui.onRefresh(() => {}); // 别冲掉正在写的字
    const kept = data.diary.get(id).draft;
    let gone = false, timer = null;
    el.innerHTML = `${heading({ back: 'diary/' + id, title: dateOf(Date.now()), right: '<span></span>' })}
        <form class="lv-mailwrite lv-diarywrite"><div class="lv-diaryhead"><label>心情<input name="mood" maxlength="${limits.mood}" autocomplete="off"></label><label>天气<input name="weather" maxlength="${limits.weather}" autocomplete="off"></label></div>
        <textarea name="text" class="lv-lines" aria-label="今天这一页" maxlength="${limits.text}" placeholder="今天……"></textarea>
        <footer><p role="status"></p><div class="lv-mailsend">${btn('cancel', '先不交了', 'lv-paperbtn')}<button type="submit" class="lv-primary"></button></div></footer></form>`;
    const $ = selector => el.querySelector(selector), fields = ['text', 'mood', 'weather'].map(key => [key, $(`[name=${key}]`)]), text = $('textarea');
    for (const [key, field] of fields) field.value = kept?.[key] ?? '';
    const values = () => Object.fromEntries(fields.map(([key, field]) => [key, field.value]));
    // stored：上次存下的；sent：最后一次发去存的，在路上时同一份不再发。
    let stored = JSON.stringify(values()), sent = stored;
    const busy = () => data.diary.busy(id);
    function paint(error = '') {
        if (gone) return;
        const on = busy();
        for (const [, field] of fields) field.readOnly = on;
        const send = $('[type=submit]');
        send.disabled = on || !text.value.trim() || !ctx.isEnabled();
        send.textContent = on ? '正在交给 TA…' : `交给${name}`;
        $('[data-act=cancel]').hidden = !on;
        const status = $('[role=status]');
        status.textContent = on ? '离开这页也不要紧。' : error || (ctx.isEnabled() ? `${back(data.diary.estimate())}。交出去就不能改了。` : '蓝图 Live 已关闭，开启后再交。');
        status.toggleAttribute('data-error', !on && !!error);
    }
    const save = async () => {
        win.clearTimeout(timer);
        const now = JSON.stringify(values());
        if (busy() || now === sent) return;
        sent = now;
        try {
            await data.diary.saveDraft(id, values());
            stored = now;
        } catch (error) {
            if (sent === now) sent = stored;
            if (!gone) showError(ctx, error);
        }
    };
    paint(kept?.error);
    ui.onLeave(data.on('diary:changed', event => {
        if (event.contactId !== id || busy() || gone) return;
        const { away, draft } = data.diary.get(id);
        // 从别处回来时正在交：交完了就回到本子。
        if (away) { gone = true; return ui.navigate('diary/' + id); }
        paint(draft?.error);
    }));
    ui.onLeave(() => { if (!text.readOnly && !gone) void save(); gone = true; win.clearTimeout(timer); });
    wire(el, { cancel: () => data.diary.cancel(id) }, {
        input: () => { paint(); win.clearTimeout(timer); timer = win.setTimeout(save, 800); },
        submit: async () => {
            if (busy() || !text.value.trim()) return;
            win.clearTimeout(timer);
            try {
                const handing = data.diary.hand(id, values());
                paint();
                const { when } = await handing;
                ui.toast(`交给${name}了，${back(when)}`);
            } catch (error) {
                const draft = data.diary.get(id).draft; // 交的时候可能已经改过草稿
                stored = sent = JSON.stringify(Object.fromEntries(fields.map(([key]) => [key, draft?.[key] ?? ''])));
                if (gone) showError(ctx, error); else paint(error?.message);
            }
        },
    });
}
