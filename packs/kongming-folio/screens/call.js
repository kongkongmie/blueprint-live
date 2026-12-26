// 空明手札 · 打电话：头像在星环中间，字幕一句句浮上来；挂断后聊天里留一条能翻看的记录。
import { shownName } from '../../../src/apps/kit.js';
import { btn, esc, icon, portrait } from '../parts.js';
import { createOrbit, orbitTokens } from '../orbit.js';
import { createSpeaker } from '../speak.js';
import { showError, wire } from './shared.js';

const two = n => String(n).padStart(2, '0');
const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${s >= 3600 ? Math.floor(s / 3600) + ':' : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`; };
const pause = text => Math.min(3200, 700 + text.length * 95); // 没开声音时，按读完一句的时间放下一句
const lineHTML = ({ who, text }) => `<p class="lv-callline" data-who="${who}">${esc(who === 'env' ? `（${text}）` : text)}</p>`;
const shownUpTo = new WeakMap(); // 离开再回来，已经放过的字幕不重放

export const callKey = () => btn('call', icon('handset', 18), 'lv-iconbtn', '打电话');
export const inCall = (data, id) => { const c = data.call?.get?.(); return c && c.phase !== 'ended' && (!id || c.contactId === id) ? c : null; };

/** 选用哪个声音念。电话和一起待着共用。 */
export function voiceSheet(ctx, speaker, { title, off, sample, done }) {
    const list = speaker.voices(), current = speaker.picked();
    ctx.ui.sheet(`<h2>${title}</h2>${list.length ? `<p class="lv-note">用这台设备自带的声音念，不花额度。标着「联网」的，会把那句话发给浏览器的语音服务。</p>
        <div class="lv-voicelist" role="radiogroup" aria-label="声音">${[{ voiceURI: '', name: off, localService: true }, ...list].map((v, i) =>
            `<button type="button" class="lv-btn" role="radio" aria-checked="${v.voiceURI === current}" data-act="pick:${i - 1}"><span>${esc(v.name.replace(/^Microsoft |^Google | Online \(Natural\).*$| - Chinese.*$/g, ''))}</span>${v.localService ? '' : '<small>联网</small>'}</button>`).join('')}</div>`
        : '<p class="lv-note">这台设备上没有中文声音。在系统设置的「文字转语音」里装一个，再回来选。</p>'}${btn('close', '完成', 'lv-primary')}`, {
        ariaLabel: title, wire: sheet => wire(sheet, { pick: at => {
            const voice = list[+at];
            speaker.pick(voice?.voiceURI ?? '');
            sheet.querySelectorAll('[role=radio]').forEach((node, i) => node.setAttribute('aria-checked', String(i - 1 === +at)));
            if (voice) void speaker.say(sample);
            done();
        } }),
    });
}

export function callPage(el, ctx, id) {
    const { data, ui, theme } = ctx, win = el.ownerDocument.defaultView;
    const contact = data.getContact(id), back = () => ui.navigate('chat/' + id);
    if (!contact || !data.call) return back();
    const name = shownName(contact), speaker = createSpeaker(win);
    let gone = false, playing = false, skip = null, seen = 0;

    el.innerHTML = `<div class="lv-callpage"><header>${btn('leave', icon('down', 20), 'lv-iconbtn', '先回聊天，电话不挂')}<span></span>${speaker.supported ? btn('voice', '', 'lv-callvoice') : ''}</header>
        <div class="lv-callface"><span class="lv-callorbit"></span>${portrait(contact, 'lv-callportrait', data.getContactAvatar?.(id) ?? '')}</div>
        <h1>${esc(name)}</h1><p class="lv-callstate" role="status"></p>
        <div class="lv-calllines lv-scroll" aria-live="polite"></div>
        <form class="lv-callsay" hidden><input name="text" aria-label="对着电话说" placeholder="说点什么…" maxlength="500" autocomplete="off"><button type="submit" class="lv-send" aria-label="说出去">${icon('send', 20)}</button></form>
        <footer></footer></div>`;
    const $ = selector => el.querySelector(selector);
    const root = el.closest?.('#bp-live-root');
    const orbit = root && createOrbit(el.ownerDocument, { mode: theme.mode, tokens: orbitTokens(root), isExpanded: ui.isExpanded, onLeave: ui.onLeave, from: 2600, moving: theme.prefs.dynamicSky !== false });
    if (orbit) $('.lv-callorbit').append(orbit);

    const now = () => inCall(data, id);
    const rest = ms => new Promise(done => { const t = win.setTimeout(done, ms); skip = () => { win.clearTimeout(t); done(); }; });
    function paintVoice() {
        const key = $('.lv-callvoice');
        if (!key) return;
        const on = speaker.voices().some(v => v.voiceURI === speaker.picked());
        key.innerHTML = icon('voice', 16) + (on ? '念出来' : '只看字幕');
        key.setAttribute('aria-pressed', String(on));
    }
    // TA 先挂的时候，等最后几句放完再收场。
    const closing = c => c?.phase === 'ended' && c.endedBy === 'ta' && c.answeredAt && seen < c.lines.length;
    function paint() {
        if (gone) return;
        const c = data.call.get(), mine = c?.contactId === id ? c : null;
        const last = closing(mine), ended = !last && (!mine || mine.phase === 'ended'), ringing = mine?.phase === 'ringing';
        const form = $('.lv-callsay'), wasHidden = form.hidden;
        form.hidden = last || ended || ringing || !!mine.error;
        form.querySelector('button').disabled = !!mine?.busy;
        if (wasHidden && !form.hidden && win.matchMedia('(hover:hover)').matches) form.elements.text.focus();
        $('.lv-callpage').dataset.phase = last ? 'talking' : mine?.phase ?? 'ended';
        const act = (op, glyph, text, cls = '') => btn(op, `<i>${icon(glyph, 24)}</i>${text}`, 'lv-callact ' + cls);
        $('footer').innerHTML = last ? '' : ended ? act('redial', 'handset', '再打过去') + act('leave', 'chat', '回聊天')
            : (mine.error ? act('retry', 'refresh', '再试一次') : ringing ? '' : act('listen', 'headphones', '听着').replace('<button ', mine.busy || playing ? '<button disabled ' : '<button '))
                + act('hangup', 'handset', '挂断', 'lv-callend');
        tick();
        void play(mine);
    }
    function tick() {
        const c = data.call.get();
        if (gone || c?.contactId !== id) return;
        const missed = c.declined ? '没有人接' : '没有接通';
        $('.lv-callstate').textContent = c.error || (c.phase === 'ringing' ? c.incoming ? '接通中…' : '正在等 TA 接…'
            : c.phase === 'ended' && !closing(c) ? c.answeredAt ? `${c.endedBy === 'ta' ? 'TA 先挂了' : '已挂断'} · ${clock(c.endedAt - c.answeredAt)}` : missed
                : clock((c.endedAt ?? Date.now()) - c.answeredAt) + (c.busy && !playing ? ' · 等 TA 开口' : ''));
        $('.lv-callstate').toggleAttribute('data-error', !!c.error);
    }
    function put(line) {
        const box = $('.lv-calllines');
        box.insertAdjacentHTML('beforeend', lineHTML(line));
        box.scrollTop = box.scrollHeight;
    }
    /** 字幕一句句放；用户一开口就全部放完。 */
    async function play(c) {
        if (!c || playing) return;
        const last = closing(c);
        playing = true;
        while (!gone) {
            const lines = data.call.get()?.lines ?? [];
            if (seen >= lines.length) break;
            const line = lines[seen++];
            put(line);
            shownUpTo.set(data, { id: c.id, seen });
            if (line.who === 'me') continue;
            const spoken = line.who === 'ta' && await speaker.say(line.text);
            if (!spoken && (seen < lines.length || last)) await rest(pause(line.text));
        }
        playing = false;
        if (!gone && last) return paint();
        if (!gone && now() && !now().busy) $('footer [data-act=listen]')?.removeAttribute('disabled');
        tick();
    }
    const flush = () => { speaker.stop(); skip?.(); };
    const attempt = async job => { try { await job(); } catch (error) { if (!gone) { showError(ctx, error); if (!now()) back(); } } };
    const dial = () => attempt(async () => {
        seen = 0;
        $('.lv-calllines').replaceChildren();
        await data.call.start(id);
    });
    const openVoices = () => voiceSheet(ctx, speaker, { title: '电话里的声音', off: '只看字幕', sample: '喂，听得见吗？', done: paintVoice });

    ui.onLeave(data.on('call:changed', paint));
    const timer = win.setInterval(tick, 500);
    ui.onRefresh?.(paint);
    ui.onLeave(() => { gone = true; win.clearInterval(timer); flush(); });
    wire(el, {
        leave: back,
        voice: openVoices,
        listen: () => attempt(() => data.call.listen()),
        retry: () => attempt(() => data.call.retry()),
        hangup: () => { flush(); return attempt(() => data.call.hangup()); },
        redial: dial,
    }, { submit: e => {
        const input = e.target.elements.text, text = input.value.trim();
        if (!text || now()?.busy) return;
        input.value = '';
        flush();
        return attempt(() => data.call.say(text));
    } });

    const open = now();
    if (open) {
        const kept = shownUpTo.get(data);
        seen = kept?.id === open.id ? Math.min(kept.seen, open.lines.length) : 0;
        open.lines.slice(0, seen).forEach(put);
        paint();
    } else void dial();
    paintVoice();
    if (speaker.supported) win.speechSynthesis.onvoiceschanged = () => { if (!gone) paintVoice(); };
}

/** TA 打过来：在哪一页都弹出来电，接了就进通话页。 */
export function watchIncoming({ data, ui, isEnabled }) {
    if (!data.call?.incoming || !data.on || !ui.onLeave) return;
    let close = null;
    const show = () => {
        const id = data.call.incoming()?.contactId, contact = id && data.getContact(id);
        if (!contact) { close?.(); close = null; return; }
        if (close || !isEnabled() || ui.canShowSheet?.() === false) return;
        ui.sheet(`<div class="lv-ring">${portrait(contact, 'lv-callportrait', data.getContactAvatar?.(id) ?? '')}<h2>${esc(shownName(contact))}</h2><p>打来电话</p>
            <div>${btn('no', `<i>${icon('handset', 24)}</i>不接`, 'lv-callact lv-callend')}${btn('yes', `<i>${icon('handset', 24)}</i>接听`, 'lv-callact lv-calltake')}</div></div>`, {
            ariaLabel: '来电', wire: (sheet, shut) => {
                close = shut;
                wire(sheet, { no: () => { close = null; shut(); data.call.decline(); }, yes: () => { close = null; shut(); ui.navigate(`chat/${id}/call`); } });
            },
        });
    };
    ui.onLeave(data.on('call:incoming', show));
    show();
}

/** 点开聊天里的通话记录：看当时说了什么。 */
export function openCallRecord(ctx, id, msg, canCall) {
    const { ui } = ctx;
    ui.sheet(`<h2>${esc(msg.missed ? msg.from === 'me' ? '没有接通' : '未接来电' : '通话 ' + msg.duration)}</h2>${msg.summary ? `<p class="lv-note">${esc(msg.summary)}</p>` : ''}
        ${msg.lines?.length ? `<div class="lv-callrecord">${msg.lines.map(lineHTML).join('')}</div>` : ''}
        <div class="lv-sheetactions">${btn('close', '关上', 'lv-paperbtn')}${canCall ? btn('dial', msg.missed && msg.from !== 'me' ? '回拨' : '再打过去', 'lv-primary') : ''}</div>`, {
        ariaLabel: '通话记录', wire: sheet => wire(sheet, { dial: () => { ui.closeSheet(); ui.navigate(`chat/${id}/call`); } }),
    });
}
