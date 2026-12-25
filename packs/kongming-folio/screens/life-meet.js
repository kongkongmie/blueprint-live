import { esc } from '../parts.js';
import { RAW } from '../materials.js';
import { canMove, playSky } from '../sky-motion.js';
import { buildWeatherView } from '../../../src/apps/weather-view.js';
import { LIFT, SUNNY, chooseSky, skyInfo, skyShelf, stockSkies } from './meet-sky.js';
import { cardPage, cardErrors } from './meet-card.js';

const ic = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const I = { back: ic('<path d="M14.5 5 8 12l6.5 7"/>'), next: ic('<path d="M9.5 5 16 12l-6.5 7"/>'), type: ic('<path d="M3 18 8 6l5 12M4.8 14h6.4M15 18l3-7 3 7M16 15.6h4"/>'), pen: ic('<path d="M12 19V5M6.5 10.5 12 5l5.5 5.5"/>'), cap: ic('<path d="M12.300 21c.200-3.500 0-6-.300-8.500M12 12.500 3.500 9C5 5.500 8 3.500 11.200 3.800L12 7.500l.8-3.700C16 3.500 19 5.500 20.500 9Z"/>'), plus: ic('<path d="M12 6v12M6 12h12"/>'), eye: ic('<path d="M3 12c3-5 6-6.500 9-6.500S18 7 21 12c-3 5-6 6.500-9 6.500S6 17 3 12Z"/><circle cx="12" cy="12" r="2.600"/>') };

const labels = { say: '台词', act: '动作', think: '心声' };
const ways = { novel: '长文', stage: '对戏' };
const errors = {
    EMPTY_TEXT: '写一句台词或动作，心声只有你自己看得见', STALE_REPLY: '上一段变了，请重新打开', SWIPE_BOUNDARY: '已经到头了',
    STOPPED: '已停止', HOST_BUSY: '酒馆正忙，稍后再试', WRITER_BUSY: '另一个标签页正在写',
    SUBAPI_UNCONFIGURED: '还没接模型，先去设置里接上', CARD_MISSING: '没有可用的角色卡，暂时无法见面',
    PHONE_ONLY: '这段人生只能对戏', RECOVERY_REQUIRED: '上次见面中断了', CHAT_CHANGED: '聊天已切换，请先恢复',
    SAVE_FAILED: '没能保存，请稍后再试', TIMEOUT: '等得太久了，请重试', UNKNOWN_OUTCOME: '连接中断，请核对上一段',
    EMPTY_REPLY: '没收到回复', LOCK_UNAVAILABLE: '这个页面无法安全写入', HOST_ONLY: '请回酒馆主页操作',
    STALE_SESSION: '这次见面已结束', NO_GENERATION: '这一段已经写完', CONTACT_MISSING: '找不到这位联系人',
};
const sessions = new WeakMap();
const setups = new WeakMap(); // data → 过往见面的地点与窗景
const missing = new Set(); // 这次运行里取不到的素材，不再反复请求
const base = RAW + 'weather/';
const online = ctx => ctx.isEnabled() && ctx.theme.prefs.onlineAssets !== false && globalThis.navigator?.onLine !== false;
const fallback = (ctx, sky) => new URL('../media/' + (ctx.theme.mode === 'night' && !SUNNY.has(sky) ? 'rain-night' : 'sun') + '.webp', import.meta.url).href;
const photo = (ctx, sky, lazy = '') => `<img ${lazy}data-weather="${sky}" src="${online(ctx) && !missing.has(base + sky + '.webp') ? base + sky + '.webp' : fallback(ctx, sky)}" alt="">`;
const button = (action, text, attr = '') => `<button type="button" data-m="${action}" ${attr}>${text}</button>`;
const pressed = value => `aria-pressed="${!!value}"`;
const clock = (data, contactId) => data.getClockState(undefined, { contactId });
export function watchWeather(el, ctx) {
    const fail = e => {
        if (!e.target.matches?.('img[data-weather]')) return;
        const still = fallback(ctx, e.target.dataset.weather);
        if (e.target.src === still) return;
        if (e.target.src.startsWith(base)) missing.add(e.target.src);
        e.target.src = still;
    };
    el.addEventListener('error', fail, true);
    ctx.ui.onLeave(() => el.removeEventListener('error', fail, true));
}
function motion(el, ctx) {
    const doc = el.ownerDocument, win = doc.defaultView;
    const reduce = win.matchMedia('(prefers-reduced-motion: reduce)');
    let movie;
    const stop = () => { movie?.stop(); movie = null; };
    function sync() {
        const panel = el.querySelector('.lv-scene');
        if (movie && movie.video.parentNode !== panel) stop();
        if (!panel || !canMove(panel.dataset.sky) || !online(ctx) || !ctx.ui.isExpanded() || doc.hidden || reduce.matches || ctx.theme.prefs.dynamicSky === false) return stop();
        if (movie) return;
        movie = playSky(doc, panel.dataset.sky, () => { movie = null; });
        panel.append(movie.video);
    }
    const observer = new win.MutationObserver(sync);
    observer.observe(el.closest('#bp-live-root'), { attributes: true, attributeFilter: ['data-collapsed'] });
    reduce.addEventListener('change', sync);
    doc.addEventListener('visibilitychange', sync);
    ctx.ui.onLeave(() => {
        observer.disconnect();
        reduce.removeEventListener('change', sync);
        doc.removeEventListener('visibilitychange', sync);
        stop();
    });
    return sync;
}
function memoryHTML(ctx, msg, setup) {
    const sky = chooseSky({ manual: setup.sky });
    const time = new Date(msg.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    return `<button class="lv-memory" type="button" data-act="reread:${esc(msg.id)}"><i>${photo(ctx, sky)}</i><div><b>${esc(setup.place || '见面')}</b>${msg.capsule.excerpt ? '<small>正文摘录</small>' : ''}<p>${esc(msg.capsule.text)}</p><span>${esc(time)}<span>重读这一页</span></span></div></button>`;
}
export function memoryCard(ctx, msg, el) {
    const { data } = ctx, { lifeId } = data.context.get();
    if (!setups.has(data)) setups.set(data, new Map());
    const known = setups.get(data), key = lifeId + '/' + msg.id;
    if (!known.has(key)) {
        known.set(key, {});
        data.lifeMeet.readMeet({ lifeId, sessionId: msg.id }).then(setup => {
            known.set(key, setup);
            const node = [...el.querySelectorAll('.lv-memory')].find(n => n.dataset.act === 'reread:' + msg.id);
            if (node) node.outerHTML = memoryHTML(ctx, msg, setup);
        }).catch(() => {});
    }
    return memoryHTML(ctx, msg, known.get(key));
}

const prose = (value, mine = false) => `<div class="lv-prose${mine ? ' lv-mineink' : ''}">${String(value ?? '').split(/\n+/).filter(Boolean).map(t => `<p>${esc(t)}</p>`).join('')}</div>`;
function turns(items, mine, avatar) {
    return items.map(x => {
        if (x.kind === 'scene') return `<p class="lv-slate">${esc(x.time)}　${esc(x.place)}</p>`;
        if (x.kind === 'env') return `<p class="lv-env">${esc(x.text)}</p>`;
        const face = avatar && !mine ? `<img src="${esc(avatar)}" alt="">` : '';
        return `<section class="lv-turn${mine ? ' lv-me' : ''}">${face}<div class="lv-lines">${mine ? '' : `<h2>${esc(x.name)}</h2>`}${x.beats.map(b => `<p class="lv-${esc(b.kind)}">${esc(b.text)}${mine && b.kind === 'think' ? '<small> · 仅自己可见</small>' : ''}</p>`).join('')}</div></section>`;
    }).join('');
}
function segment(x, avatar) {
    return (x.stage ? turns(x.stage.user, true) + turns(x.stage.reply, false, avatar) : prose(x.userText, true) + prose(x.display))
        + (x.capsule ? `<details class="lv-mcap"><summary>${I.cap}${esc(Array.from(x.capsule).length > 13 ? Array.from(x.capsule).slice(0, 12).join('') + '…' : x.capsule)}</summary><p>${esc(x.capsule)}</p></details>` : '');
}

export function lifePage(el, ctx, id, card) {
    const { data, ui } = ctx, api = data.lifeMeet;
    const { lifeId } = data.context.get();
    const key = lifeId + '/' + id;
    const who = data.getContacts().find(c => c.id === id);
    const agreements = data.getAgreements(id, 'active').slice(-6);
    const now = clock(data, id);
    const wx = buildWeatherView(data, { contactId: id }).ta;
    const month = Number(now.dateStr.split('-')[1]);
    const options = { weather: wx?.current?.text, hour: Number(now.clock.split(':')[0]), city: wx?.city, forest: /森(林)?|林区|山林/.test(wx?.city || who.city || ''),
        season: '冬春夏秋'[Math.floor(month % 12 / 3)], date: now.dateStr };
    const initial = { sky: chooseSky(options), way: who.cardAvatar ? 'novel' : 'stage', length: 800, kind: 'say', beats: [], novel: '', stage: '',
        date: now.displayDate, time: now.clock, place: agreements.find(a => a.whereText)?.whereText || '', think: true, segments: [] };
    if (!sessions.has(data)) sessions.set(data, new Map());
    const drafts = sessions.get(data);
    const s = card ? initial : drafts.get(key) ?? initial;
    if (!card) drafts.set(key, s);
    s.repaint = paint;
    const back = () => ui.navigate('chat/' + id);
    let gone = false, places = agreements.map(a => a.whereText).filter(Boolean);
    let frame, target = '', shown = '';
    const win = el.ownerDocument.defaultView;
    ui.onLeave(() => { gone = true; delete s.repaint; win.cancelAnimationFrame(frame); });
    ui.onRefresh(() => {});
    el.innerHTML = '<div class="lv-meet-ui"><p role="status">正在翻页…</p></div>';
    const page = el.firstElementChild;
    const sync = motion(el, ctx);
    watchWeather(el, ctx);
    const find = sel => page.querySelector(sel);
    const active = () => s.sessionId || card;
    const stage = () => s.way === 'stage';
    const note = () => s.error ? `<p class="lv-mnote" role="status">${esc(s.error)}</p>` : '';
    const scene = () => `<div class="lv-scene" data-sky="${s.sky}" data-shade="${skyInfo(s.sky)?.[2] ? 'night' : 'day'}" style="--lv-lift:-${active() && stage() ? 0 : LIFT[s.sky] ?? 0}%">${photo(ctx, s.sky)}</div>`;
    const header = () => `<header class="lv-meetbar">${button('back', I.back, 'aria-label="返回聊天"')}${active() ? (
        stage() ? button('eye', I.eye, pressed(s.think) + ' aria-label="显示 TA 的心声"') : button('size', I.type, 'aria-label="调整字号"'))
        + `<div class="lv-style">${Object.entries(ways).map(([k, v]) => button('way:' + k, v, pressed(k === s.way))).join('')}</div>`
        + (card || s.recovery ? '' : button('leave', '散场', 'class="lv-part"')) : ''}</header>`;
    const skyrow = () => skyShelf().map(k => button('sky:' + k, photo(ctx, k, 'loading="lazy" ') + `<span>${esc(skyInfo(k)[0])}</span>`, pressed(k === s.sky))).join('');
    // 名单到了只换窗景这一排和画面的明暗，不重画整页，免得打断正在写的字。
    async function restock() {
        if (!online(ctx)) return;
        const abort = new AbortController();
        ui.onLeave(() => abort.abort());
        const old = skyShelf().map(k => k + skyInfo(k)).join();
        const res = await fetch(base + 'skies.json', { signal: abort.signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
        if (!res.ok || !stockSkies(await res.json()) || gone) return;
        dress(find('.lv-scene'));
        const row = find('.lv-skyrow');
        if (!row || old === skyShelf().map(k => k + skyInfo(k)).join()) return;
        const x = row.scrollLeft;
        row.innerHTML = skyrow();
        row.scrollLeft = x;
    }
    function dress(panel) {
        if (!panel) return;
        panel.dataset.shade = skyInfo(s.sky)?.[2] ? 'night' : 'day';
        panel.style.setProperty('--lv-lift', '-' + (active() && stage() ? 0 : LIFT[s.sky] ?? 0) + '%');
    }
    function before() {
        const dedicated = api.route?.({ lifeId, contactId: id }) === 'dedicated';
        const canCard = !dedicated && data.capabilities?.dedicatedMeet && !who.cardAvatar && !data.lives.list().find(l => l.lifeId === lifeId)?.phoneOnly;
        return `<div class="lv-beforebody"><small>今天 ${esc(s.time)}${skyInfo(s.sky)?.[1] ? '，' + skyInfo(s.sky)[1] : ''}</small><h1>去见${esc(who.remark || who.name)}</h1>
        <div class="lv-places">${places.map((v, i) => button('place:' + i, esc(v), pressed(!s.other && s.place === v))).join('')}${button('other', '别处', pressed(s.other))}</div>
        ${s.other || !places.length ? `<input class="lv-mplace" maxlength="40" aria-label="见面地点" placeholder="在哪里见？" value="${esc(s.place)}">` : ''}
        <div class="lv-ways">${Object.entries(ways).map(([k, v]) => button('way:' + k, `<b>${v}</b><span>${k === 'novel' ? '写成小说，一次一段' : '一人一句，你演自己'}</span>`, pressed(k === s.way))).join('')}</div>
        ${!stage() && api.route ? '<p>' + (dedicated ? '这次用 TA 的酒馆角色卡和你的酒馆预设写长文。' : data.capabilities?.localTools ? '这次用手机档案和对话线路写长文。' : '这次用 TA 的手机档案，在 Live 里写长文。') + (canCard ? button('make-card', '想用酒馆预设写，先给 TA 做张角色卡', 'class="lv-link"') : '') + '</p>' : ''}
        ${data.capabilities?.localNovel && !dedicated && !stage() ? `<div class="lv-places" aria-label="篇幅">${[400, 800, 1500].map(n => button('length:' + n, '约 ' + n + ' 字', pressed(n === s.length))).join('')}</div>` : ''}
        ${agreements.length ? `<details><summary class="lv-bring"><small>带去</small>${esc(agreements[0].text)}${I.next}</summary>${agreements.map(a => `<p>${esc([a.whenText, a.whereText, a.text].filter(Boolean).join(' · '))}</p>`).join('')}</details>` : ''}
        <div class="lv-skyrow">${skyrow()}</div></div>
        <footer class="lv-go">${note()}${button('enter', s.busy ? '正在翻页…' : '翻开这一页')}</footer>`;
    }
    function pen() {
        if (card) return '';
        if (s.recovery && !s.busy) return `<footer class="lv-pen">${note()}上次见面中断了<div class="lv-mtools">${button('rollback', '接着写')}${button('return', '放弃这一轮并返回')}</div></footer>`;
        if (s.busy) return `<footer class="lv-pen"><div class="lv-mtools">${s.writing ? '正在写…' + button('stop', '停止') : '请稍候…'}</div></footer>`;
        const row = stage() ? `<div class="lv-mtools">${Object.entries(labels).map(([k, v]) => button('kind:' + k, v, pressed(k === s.kind))).join('')}${button('plus', I.plus, 'aria-label="再添一段"')}</div>
        <div class="lv-mqueue">${s.beats.map((b, i) => button('edit:' + i, esc(labels[b.kind] + ' · ' + b.text))).join('')}</div>` : '';
        return `<footer class="lv-pen">${note()}${row}<div class="lv-penrow"><textarea rows="1" aria-label="写下一段" placeholder="${stage() ? ({ say: '你说……', act: '你做了什么', think: '只有自己看得见' })[s.kind] : '接着写，或只说想做什么'}">${esc(s[s.way])}</textarea>${button('send', I.pen, 'class="lv-msend" aria-label="发出"')}</div></footer>`;
    }
    function content() {
        let list = s.segments;
        if (s.rewrite && s.writing) list = list.slice(0, -1);
        const last = list.at(-1);
        const versions = last && !card && !s.busy && !s.recovery ? `<div class="lv-versions">${button('left', I.back, last.swipeId ? 'aria-label="上一版"' : 'disabled')}<span>${last.swipeId + 1} / ${last.swipeCount}</span>${button('right', I.next, last.swipeId + 1 < last.swipeCount ? 'aria-label="下一版"' : 'disabled')}${button('add', '重写这段', 'class="lv-again"')}</div>` : '';
        const pending = s.writing ? (s.pending || '') + '<div class="lv-prose lv-stream" aria-live="off"></div>' : '';
        const excerpt = card?.capsule.excerpt ? `<p class="lv-excerpt"><small>没有整理出摘要，这一句摘自正文</small>${esc(card.capsule.text)}</p>` : '';
        const html = list.map(x => segment(x, data.getContactAvatar?.(id))).join('') + excerpt + versions + pending;
        return stage() ? `<div class="lv-play">${html || `<p class="lv-slate">${esc(s.place || '见面')}</p>`}</div>`
            : `<div class="lv-read"><div class="lv-mchapter"><small>${esc(s.date)}　${esc(s.time)}</small><h1>${esc(s.place || '见面')}</h1></div><div class="lv-mpaper">${html}</div></div>`;
    }
    const reader = () => find('.lv-play,.lv-read,.lv-beforebody');
    const near = box => box.scrollHeight - box.clientHeight - box.scrollTop < 48;
    function paint(scroll = '') {
        if (gone) return;
        const old = reader(), top = old?.scrollTop || 0, x = find('.lv-skyrow')?.scrollLeft || 0;
        const follow = scroll === 'end' || (scroll === 'follow' && old && near(old));
        const prev = find('.lv-scene'), row = find('.lv-skyrow');
        const keep = prev?.dataset.sky === s.sky;
        page.dataset.think = s.think ? 'on' : 'off';
        page.dataset.large = s.large ? 'yes' : 'no';
        if (s.make) {
            const typed = find('.lv-cardbody')?.scrollTop || 0;
            page.innerHTML = `<section class="lv-mpage lv-cardmake${s.make.fields ? ' lv-cardedit' : ''}"><header class="lv-meetbar">${button('card-back', I.back, 'aria-label="收起这一页"')}</header>${cardPage(s.make, { name: who.remark || who.name, staged: !!s.sessionId })}</section>`;
            find('.lv-cardbody').scrollTop = typed;
            sync();
            return;
        }
        page.innerHTML = `<section class="lv-mpage lv-${active() ? s.way : 'before'}">${keep ? '<div class="lv-scene"></div>' : scene()}${header()}${active() ? content() + pen() : before()}</section>`;
        const panel = find('.lv-scene');
        if (keep) {
            dress(prev);
            panel.replaceWith(prev);
        }
        const box = reader();
        box.onscroll = () => find('.lv-meetbar').classList.toggle('lv-strip', box.matches('.lv-read') && box.scrollTop > 210);
        box.scrollTop = follow ? box.scrollHeight : scroll === 'start' ? 0 : top;
        box.onscroll();
        const fresh = find('.lv-skyrow');
        if (fresh && row) { // 缩略图接着用，不闪
            for (const b of row.children) b.setAttribute('aria-pressed', b.dataset.m === 'sky:' + s.sky);
            fresh.replaceWith(row);
        }
        if (fresh) (row ?? fresh).scrollLeft = x;
        if (find('.lv-stream')) find('.lv-stream').textContent = shown || s.partial || '';
        sync();
    }
    function stream() {
        if (gone || !s.writing) return;
        const out = find('.lv-stream');
        if (!out) return;
        const box = reader(), follow = near(box);
        shown = target.slice(0, shown.length + Math.max(1, Math.ceil((target.length - shown.length) / 12)));
        out.textContent = shown;
        if (follow) box.scrollTop = box.scrollHeight;
        frame = shown === target ? null : win.requestAnimationFrame(stream);
    }
    ctx.on('lifeMeet:text', e => {
        if (card || e.sessionId !== s.sessionId || !s.writing) return;
        target = s.partial = e.text;
        if (!frame) frame = win.requestAnimationFrame(stream);
    });

    function restore(status) {
        if (s.sessionId && s.sessionId !== status.sessionId) Object.assign(s, initial, { make: null });
        Object.assign(s, { place: status.place || s.place,
            sessionId: status.sessionId, chatKey: status.chatKey, sky: chooseSky({ manual: status.sky || s.sky }),
            way: status.kind === 'stage' ? 'stage' : 'novel', segments: status.segments, recovery: status.phase === 'recovery' });
        if (status.text && !s.beats.length && !s[s.way]) s[s.way] = status.text;
    }
    const localErrors = data.capabilities?.localTools && {
        HOST_BUSY: '还有一段正在写，请稍候', SUBAPI_UNCONFIGURED: '请先在手札接好对话线路', HOST_ONLY: '请回人生列表再试',
    };
    const fail = err => { s.error = localErrors?.[err.code] || errors[err.code] || '没能写完，请再试一次'; };
    async function init() {
        if (card) {
            const record = await api.readMeet({ lifeId, sessionId: card.id });
            if (!record.segments?.length) throw Error();
            const at = new Date(card.createdAt);
            const segments = record.segments.map(x => ({ ...x }));
            if (!card.capsule.excerpt && !segments.some(x => x.capsule)) segments.at(-1).capsule = card.capsule.text;
            Object.assign(s, { sessionId: card.id, segments, place: record.place || '', sky: chooseSky({ manual: record.sky }),
                way: record.kind === 'stage' ? 'stage' : 'novel',
                date: at.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' }),
                time: at.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) });
        } else {
            if (s.busy) { paint('end'); return; }
            const status = await api.status();
            if (gone) return;
            if (status.sessionId) {
                if (status.lifeId !== lifeId || status.contactId !== id) { back(); ui.toast('请先回到上次见面'); return; }
                restore(status);
                if (gone) return;
            } else {
                if (s.sessionId) { drafts.delete(key); back(); return; }
                places = [...new Set([...places, ...await data.getLocationChoices(id).catch(() => [])])].slice(0, 4);
                s.place ||= places[0] || '';
            }
        }
        paint('start');
    }
    restock().catch(() => {}); // 取不到就用手边这份
    init().catch(() => {
        if (gone) return;
        back();
        ui.toast('暂时打不开');
    });
    page.oninput = e => {
        if (e.target.dataset.field) s.make.fields[e.target.dataset.field] = e.target.value;
        else if (e.target.matches('textarea')) {
            s[s.way] = e.target.value;
            e.target.style.height = '44px';
            e.target.style.height = e.target.scrollHeight + 'px';
        } else s.place = e.target.value;
    };
    async function run(action) {
        const sessionId = s.sessionId;
        s.busy = true;
        s.error = '';
        const sending = action === 'send';
        s.rewrite = action === 'add';
        s.writing = sending || s.rewrite;
        const text = s[s.way].trim();
        const beats = [...s.beats, ...(text ? [{ kind: s.kind, text }] : [])];
        const last = s.segments.at(-1);
        s.pending = s.rewrite ? (last.stage ? turns(last.stage.user, true) : prose(last.userText, true))
            : stage() ? turns([{ beats }], true) : prose(text, true);
        target = shown = '';
        paint(s.writing ? 'end' : '');
        try {
            if (action === 'enter') {
                const entered = await api.enter({ lifeId, contactId: id, kind: s.way, place: s.place, sky: s.sky, weather: skyInfo(s.sky)?.[1] || wx?.current?.text || "", length: s.length });
                Object.assign(s, { sessionId: entered.sessionId, chatKey: entered.chatKey });
            } else if (action === 'leave' || action === 'return') {
                if (action === 'leave') {
                    const result = await api.leave({ sessionId });
                    if (!result.capsule && s.segments.length) ui.toast('没有摘要，未生成画卡');
                }
                else await api.recover({ action });
                drafts.delete(key);
                if (!gone) back();
                return;
            } else if (action === 'rollback') {
                const recovered = await api.recover({ action });
                if (!recovered?.sessionId) { drafts.delete(key); if (!gone) back(); return; }
                restore(recovered);
            } else if (sending) {
                const result = stage() ? await api.sendStage({ sessionId, beats }) : await api.send({ sessionId, text });
                s.segments.push(result);
                s[s.way] = '';
                if (stage()) s.beats = [];
            } else {
                const change = last.stage ? api.changeStage : api.change;
                s.segments[s.segments.length - 1] = await change({ sessionId, action });
            }
        } catch (err) {
            if (err.code === 'CARD_MISSING' && s.way === 'novel') openCard();
            else {
                fail(err);
                if (err.recoveryRequired || ['CHAT_CHANGED', 'RECOVERY_REQUIRED'].includes(err.code)) {
                    const status = await api.status();
                    if (status.sessionId) restore(status);
                }
            }
        } finally {
            win.cancelAnimationFrame(frame);
            frame = null;
            s.busy = s.writing = false;
            s.pending = s.partial = '';
            s.repaint?.(action === 'enter' ? 'start' : 'follow');
        }
    }
    // 只有点「整理」才请求副 API；草稿和已改的字留在内存里，切页、换日夜都不丢。
    function openCard() {
        s.error = '';
        s.make ??= { phase: 'intro' };
    }
    const cardFail = (make, err) => {
        make.code = err.code ?? (err.kind === 'unconfigured' ? 'SUBAPI_UNCONFIGURED' : '');
        make.error = cardErrors[make.code] || (err.kind === 'disabled' ? '蓝图 Live 已关闭' : '没成功，请再试一次');
    };
    async function draftCard() {
        const make = s.make, controller = make.controller = new AbortController();
        Object.assign(make, { phase: 'busy', error: '', code: '' });
        paint();
        try {
            const result = await api.card.draft({ lifeId, contactId: id, signal: controller.signal });
            if (controller.signal.aborted) return;
            Object.assign(make, { phase: 'edit', draftId: result.draftId, fields: result.fields });
        } catch (err) {
            if (controller.signal.aborted) return;
            make.phase = 'intro';
            cardFail(make, err);
        }
        s.repaint?.();
    }
    function cancelCard() {
        if (s.make.phase !== 'busy') return;
        s.make.controller.abort();
        Object.assign(s.make, { phase: 'intro', error: '已取消，什么都没存' });
    }
    /** 改走对戏，写了一半的字跟着过去。 */
    function toStage() {
        if (!s.stage) Object.assign(s, { stage: s.novel, novel: '' });
        s.make = null;
        s.way = 'stage';
        if (!s.sessionId) return run('enter');
        paint('end');
    }
    async function saveCard() {
        const make = s.make;
        if (!make.fields.name.trim() || !make.fields.description.trim()) {
            make.error = '名字和描述要填上';
            return paint();
        }
        Object.assign(make, { phase: 'saving', error: '', code: '' });
        s.busy = true;
        paint();
        try {
            try {
                await api.card.save({ lifeId, contactId: id, draftId: make.draftId, fields: make.fields, confirm: true });
            } catch (err) {
                if (err.code !== 'CARD_ALREADY_BOUND') throw err;
            }
            // 收好当前场次，再用新卡开启酒馆长文。
            if (s.sessionId) {
                await api.leave({ sessionId: s.sessionId });
                Object.assign(s, { sessionId: null, chatKey: null, segments: [], beats: [] });
            }
        } catch (err) {
            make.phase = 'edit';
            cardFail(make, err);
            s.busy = false;
            s.repaint?.();
            return;
        }
        if (!s.novel) Object.assign(s, { novel: s.stage, stage: '' });
        Object.assign(s, { make: null, way: 'novel', busy: false });
        return run('enter');
    }
    page.onclick = async e => {
        const raw = e.target.closest('[data-m]')?.dataset.m;
        if (!raw) return;
        const [a, v] = raw.split(':');
        if (s.make) {
            if (s.busy) return;
            if (a === 'card-draft') return draftCard();
            if (a === 'card-save') return saveCard();
            if (a === 'card-stage') { cancelCard(); return toStage(); }
            if (a === 'card-connect') { s.make = null; return ui.navigate('settings'); }
            if (a === 'card-cancel') cancelCard();
            else if (a === 'card-back') { cancelCard(); s.make = null; }
            return paint();
        }
        if (a === 'back' && (!s.busy || s.writing)) return back();
        if (a === 'stop') {
            try { await api.stop({ sessionId: s.sessionId }); } catch (err) { ui.toast(errors[err.code] || '稍后再试'); }
            return;
        }
        if (s.busy) return;
        if (a === 'make-card') { openCard(); return paint(); }
        if (a === 'way') {
            s.error = '';
            if (s.sessionId && !card) {
                if (v === 'novel' && s.chatKey === null && s.way === 'stage' && !data.capabilities?.localNovel) { openCard(); return paint(); }
                try { await api.updateMeet({ lifeId, sessionId: s.sessionId, kind: v }); }
                catch (err) { fail(err); return paint(); }
            }
            s.way = v;
        }
        else if (a === 'size') s.large = !s.large;
        else if (a === 'eye') s.think = !s.think;
        else if (card) return;
        else if (a === 'sky') s.sky = chooseSky({ manual: v });
        else if (a === 'place') { s.other = false; s.place = places[v]; }
        else if (a === 'other') { s.other = true; s.place = ''; }
        else if (a === 'kind') s.kind = v;
        else if (a === 'plus') {
            if (!s.stage.trim()) return find('textarea').focus();
            s.beats.push({ kind: s.kind, text: s.stage.trim() });
            s.stage = '';
        } else if (a === 'edit') {
            if (s.stage.trim()) return ui.toast('请先添上手里的这一段');
            const b = s.beats.splice(Number(v), 1)[0];
            s.kind = b.kind;
            s.stage = b.text;
        } else {
            if (a.startsWith('length:')) { s.length = Number(a.split(':')[1]); return paint(); }
            if (a === 'send' && !s[s.way].trim() && !(stage() && s.beats.length)) return find('textarea').focus();
            if (a === 'enter' && !s.place.trim()) { ui.toast('请填一个见面地点'); return find('input')?.focus(); }
            return run(a);
        }
        paint();
        if (a === 'other') find('input').focus();
        if (['plus', 'edit', 'kind'].includes(a)) find('textarea').focus();
    };
}
