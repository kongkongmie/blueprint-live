import { soundField, soundBar, withDucking } from './ambient/controls.js';
// 空明手札 · 一起待着：一页安静的纸，中间是还剩多久，TA 在旁边做自己的事，隔一阵冒一句，浮出来又淡下去。
import { shownName } from '../../../src/apps/kit.js';
import { btn, esc, icon, portrait } from '../parts.js';
import { createSpeaker } from '../speak.js';
import { voiceSheet } from './call.js';
import { showError, wire } from './shared.js';
import { fruitArt, growthStage, growthLabels } from './fruit-art.js';
import { stayTyping, typeForm, typeKey } from './stay-type.js';

const VOICE_KEY = 'bp-live-stay-voice'; // 和电话分开记，默认都是关的
const RECENT = 9000;   // 离开一下再回来，这么近的话还浮着
const REST = 1200;     // 连着点也慢慢出，不会一下子用光
const two = n => String(n).padStart(2, '0');
const clock = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${two(Math.floor(s / 60))}:${two(s % 60)}`; };
const linger = text => Math.min(14_000, 5200 + text.length * 190);
const spoken = text => text.replace(/[（(][^（()）]*[)）]/g, '').trim();
const LABELS = { work: '工作', study: '学习', read: '看书', tidy: '收拾', sleep: '睡前', any: '各待各的' };
const askedAs = s => [LABELS[s.what], s.goal].filter(Boolean).join(' · ');

export const inStay = (data, id) => { const s = data.stay?.get?.(); return s && s.phase !== 'ended' && (!id || s.contactId === id) ? s : null; };

/** 做什么、多久、弄完什么。 */
export function openStayForm(ctx, id) {
    const { data, ui } = ctx, { ambient, kinds, minutes } = data.stay.options(), was = data.stay.get();
    // 没开始成的那次写过的话还在
    const kept = was?.contactId === id && !was.elapsed && was.phase === 'ended' ? was : { what: 'work', minutes: 25, goal: '' };
    const pick = (name, value, text, on) => `<label><input type="radio" name="${name}" value="${value}" ${on ? 'checked' : ''}><span>${text}</span></label>`;
    ui.sheet(`<form class="lv-richform lv-stayform"><h2>一起待着</h2><p class="lv-note">连着线，各做各的。</p>
        <fieldset class="lv-staypick"><legend>做什么</legend>${Object.entries(kinds).map(([key, text]) => pick('what', key, text, key === kept.what)).join('')}</fieldset>
        <fieldset class="lv-staypick" data-four><legend>多久</legend>${minutes.map(n => pick('minutes', n, `${n} 分`, n === kept.minutes)).join('')}</fieldset>
        ${soundField(ambient)}
        <label class="lv-field">我要弄完什么（可不写）<input name="goal" maxlength="80" autocomplete="off" value="${esc(kept.goal)}"></label>
        <p class="lv-stayerror" role="alert" hidden></p>
        <div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">开始</button></div></form>`, {
        ariaLabel: '一起待着', wire: (sheet, close) => {
            const form = sheet.querySelector('form'), submit = form.querySelector('[type=submit]'), note = form.querySelector('.lv-stayerror');
            wire(sheet, { lines: () => { close(); ui.navigate('settings'); } }, { submit: async () => {
                if (submit.disabled) return;
                submit.disabled = true;
                try {
                    await data.stay.start(id, { sound: form.elements.sound?.value, what: form.elements.what.value, minutes: Number(form.elements.minutes.value), goal: form.elements.goal.value });
                    close();
                    ui.navigate(`chat/${id}/stay`);
                } catch (error) {
                    submit.disabled = false;
                    note.hidden = false;
                    note.innerHTML = esc(error?.message ?? String(error)) + (error?.kind !== 'unconfigured' ? '' : data.capabilities?.localTools
                        ? ' <button type="button" class="lv-btn lv-link" data-local-book="lines">去接线路</button>' : ' ' + btn('lines', '去设置', 'lv-link'));
                }
            } });
        },
    });
}

/** 看着的时候屏幕别灭；浏览器不给就算了。 */
function keepAwake(win, wanted) {
    const doc = win.document;
    let lock = null, asking = false, off = false;
    const drop = () => { lock?.release?.()?.catch?.(() => {}); lock = null; };
    async function sync() {
        if (off || doc.hidden || !wanted()) return drop();
        if (asking || (lock && !lock.released) || !win.navigator.wakeLock?.request) return;
        asking = true;
        try { lock = await win.navigator.wakeLock.request('screen'); } catch { /* 省电模式或不支持 */ }
        asking = false;
        if (off || !wanted()) drop();
    }
    doc.addEventListener('visibilitychange', sync);
    return { sync, stop() { off = true; doc.removeEventListener('visibilitychange', sync); drop(); } };
}

export function stayPage(el, ctx, id, { backPath = 'chat/' + id, backText = '回聊天', again = null, fruit = false } = {}) {
    const { data, ui } = ctx, win = el.ownerDocument.defaultView;
    const contact = data.getContact(id), back = () => ui.navigate(backPath);
    const first = data.stay?.get();
    if (!contact || first?.contactId !== id || first.phase === 'ended') return back();
    const { ambient } = data.stay.options();
    const name = shownName(contact), speaker = withDucking(createSpeaker(win, VOICE_KEY), ambient);
    const voiceOn = () => speaker.voices().some(v => v.voiceURI === speaker.picked());
    const mine = () => { const s = data.stay.get(); return s?.contactId === id ? s : null; };
    let sid = first.id, gone = false, fade = null, seen = first.line ? first.line.at - (first.line.ago > RECENT ? 0 : 1) : 0, poked = 0, drawn = '', bye = false, touched = false;

    el.innerHTML = `<div class="lv-staypage" ${fruit ? 'data-fruit' : ''}><header>${btn('leave', icon('down', 20), 'lv-iconbtn', '先' + backText + '，不会中断')}<span></span>${speaker.supported ? btn('voice', '', 'lv-callvoice') : ''}</header>
        <main><p class="lv-stayask"></p><div class="lv-stayclock" role="timer"></div>${fruit ? `<div class="lv-fruit-duet"><div class="lv-fruit-growing">${fruitArt(0)}<span>萌芽</span></div>` : ''}
        <button type="button" class="lv-btn lv-stayface" data-act="poke" aria-label="点一下 ${esc(name)}"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="57"/><circle class="lv-staygone" cx="60" cy="60" r="57" pathLength="100"/></svg>${portrait(contact, 'lv-stayportrait', data.getContactAvatar?.(id) ?? '')}</button>${fruit ? '</div>' : ''}
        <p class="lv-staydoing"></p><div class="lv-staysay" aria-live="polite"></div></main><div class="lv-ambient"></div>${typeForm}<footer></footer></div>`;
    const $ = selector => el.querySelector(selector), page = $('.lv-staypage');
    const paintSound = soundBar(el, ambient);
    const rootStyle = el.closest?.('#bp-live-root')?.style; // 提示条让开底下的按钮
    rootStyle?.setProperty('--lv-toast-lift', '112px');
    ui.onLeave(() => rootStyle?.removeProperty('--lv-toast-lift'));

    function paintVoice() {
        const key = $('.lv-callvoice');
        if (!key) return;
        key.innerHTML = icon('voice', 16) + (voiceOn() ? '念出来' : '不朗读');
        key.setAttribute('aria-pressed', String(voiceOn()));
    }
    function say(text, { stir = false, stay = false } = {}) {
        win.clearTimeout(fade);
        $('.lv-staysay').innerHTML = `<p ${stir ? 'data-stir' : ''}>${esc(text)}</p>`;
        if (!stay) fade = win.setTimeout(() => $('.lv-staysay p')?.toggleAttribute('data-fading', true), stir ? 3200 : linger(text));
        if (!stir && spoken(text)) { speaker.stop(); void speaker.say(spoken(text)); }
    }
    const awake = keepAwake(win, () => { const s = mine(); return s?.phase === 'running' && !s.paused && (s.what !== 'sleep' || voiceOn()); });

    function paint() {
        const s = mine();
        if (gone) return;
        if (!s) return back();
        if (s.id !== sid) { // 在这一页又开了一段
            Object.assign(page.dataset, { phase: '' });
            [sid, seen, drawn, bye, touched] = [s.id, 0, '', false, false];
            win.clearTimeout(fade);
            $('.lv-staysay').replaceChildren();
        }
        const ended = s.phase === 'ended', waiting = s.phase === 'preparing', state = ended ? 'ended' : waiting ? s.error ? 'error' : 'waiting' : s.paused ? 'paused' : 'running';
        page.dataset.phase = state;
        page.toggleAttribute('data-sleep', s.what === 'sleep');
        $('.lv-stayask').textContent = askedAs(s);
        $('.lv-stayclock').textContent = clock(ended && s.full ? 0 : s.total - s.elapsed);
        if (fruit) {
            const level = growthStage(s.elapsed, s.total, ended && s.full);
            const art = $('.lv-fruit-growing .lv-fruit-art'), label = $('.lv-fruit-growing span');
            if (art.dataset.growth !== String(level)) art.dataset.growth = String(level);
            const text = ended ? s.full ? '收获一颗果实' : '未成熟 · 本轮未收获' : growthLabels[level];
            if (label.textContent !== text) label.textContent = text;
        }
        $('.lv-staygone').style.strokeDashoffset = String(100 - s.elapsed / s.total * 100);
        const doing = { waiting: `${name}正在准备`, error: s.error, paused: '已暂停', ended: s.full ? `待满了 ${s.minutes} 分钟` : s.kept ? '先到这儿' : '时间太短，这次不记录' }[state]
            ?? (s.doing || `${name}在旁边`);
        if ($('.lv-staydoing').textContent !== doing) $('.lv-staydoing').textContent = doing;
        if (drawn !== state) {
            drawn = state;
            const act = (op, glyph, text) => btn(op, icon(glyph, 18) + text, 'lv-stayact');
            $('footer').innerHTML = { waiting: act('stop', 'close', '算了'), error: act('retry', 'refresh', '再试一次') + act('stop', 'close', '算了'),
                paused: act('resume', 'play', '继续') + act('stop', 'check', '结束'), running: act('pause', 'pause', '暂停') + typeKey + act('stop', 'check', '结束'),
                ended: act('again', 'refresh', '再待一会儿') + act('leave', 'chat', backText) }[state];
            $('.lv-stayface').disabled = state !== 'running';
            void awake.sync();
        }
        paintSound();
        typing.paint();
        if (state === 'running' && s.line && s.line.at > seen) { seen = s.line.at; say(s.line.text); }
        else if (state === 'running' && !s.line && !touched && !$('.lv-staysay p')) $('.lv-staysay').innerHTML = '<p data-stir>想听 TA 说话，就点一下 TA</p>';
        if (ended && !bye) {
            bye = true;
            if (s.last) say(s.last, { stay: true }); else $('.lv-staysay').replaceChildren();
        }
    }
    const attempt = async job => { try { await job(); } catch (error) { if (!gone) { showError(ctx, error); paint(); } } };

    const typing = stayTyping(el, data.stay, { current: mine, fail: error => { if (!gone) { showError(ctx, error); paint(); } } });
    ui.onLeave(data.on('stay:changed', paint));
    ui.onRefresh?.(paint);
    const timer = win.setInterval(paint, 500);
    ui.onLeave(() => { gone = true; win.clearInterval(timer); win.clearTimeout(fade); speaker.stop(); awake.stop(); });
    wire(el, {
        leave: back,
        voice: () => voiceSheet(ctx, speaker, { title: '要不要念出来', off: '不朗读', sample: '我在。', done: () => { paintVoice(); void awake.sync(); } }),
        poke: () => attempt(async () => {
            if (Date.now() - poked < REST) return;
            poked = Date.now();
            touched = true;
            const reply = await data.stay.poke();
            if (reply && !gone) say(reply.text, reply);
        }),
        pause: () => attempt(() => { speaker.stop(); return data.stay.pause(); }),
        resume: () => attempt(() => data.stay.resume()),
        retry: () => attempt(() => data.stay.retry()),
        stop: () => attempt(async () => { const s = mine(); await data.stay.end(); if (s?.phase === 'preparing') back(); }),
        again: again ?? (() => openStayForm(ctx, id)),
        ...typing.handlers,
    }, { submit: typing.submit });
    paintVoice();
    paint();
    if (speaker.supported) win.speechSynthesis.onvoiceschanged = () => { if (!gone) paintVoice(); };
}

/** 聊天里的卡片：做了什么、多久、TA 最后那句。 */
export function stayCard(msg) {
    return `<div class="lv-staycard" data-msg="${esc(msg.id)}">${btn('stay-record:' + msg.id, `<small>${icon('stay', 15)}一起待着 · ${esc(msg.duration)}</small>
        <b>${esc(askedAs(msg))}</b>${msg.last ? `<q>${esc(msg.last)}</q>` : ''}`, 'lv-staynote', '翻看这段时间')}</div>`;
}

export function openStayRecord(ctx, msg, again) {
    const { ui } = ctx;
    ui.sheet(`<h2>${esc(askedAs(msg))}</h2><p class="lv-note">${esc(msg.duration)}${msg.full ? '，待满了' : `，说好的是 ${esc(msg.minutes)} 分钟`}${msg.doing ? `。TA ${esc(msg.doing)}` : ''}</p>
        <ol class="lv-staylines">${(msg.lines ?? []).map(({ at, text, who }) => `<li ${who === 'me' ? 'data-me' : ''}><time>${clock(at)}</time><p>${who === 'me' ? '我：' : ''}${esc(text)}</p></li>`).join('')}</ol>
        <div class="lv-sheetactions">${btn('close', '关上', 'lv-paperbtn')}${again ? btn('again', '再待一会儿', 'lv-primary') : ''}</div>`, {
        ariaLabel: '一起待着的记录', wire: sheet => wire(sheet, { again: () => { ui.closeSheet(); again?.(); } }),
    });
}
