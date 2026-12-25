import { esc } from '../../parts.js';
import { LIFT, skyInfo, skyShelf, stockSkies } from '../meet-sky.js';
import { novelParas } from '../../../../src/apps/kit.js';
import { base, online } from './meet-weather.js';

const ic = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const I = { back: ic('<path d="M14.5 5 8 12l6.5 7"/>'), next: ic('<path d="M9.5 5 16 12l-6.5 7"/>'), type: ic('<path d="M3 18 8 6l5 12M4.8 14h6.4M15 18l3-7 3 7M16 15.6h4"/>'), pen: ic('<path d="M12 19V5M6.5 10.5 12 5l5.5 5.5"/>'), cap: ic('<path d="M12.300 21c.200-3.500 0-6-.300-8.500M12 12.500 3.500 9C5 5.500 8 3.500 11.200 3.800L12 7.500l.8-3.700C16 3.500 19 5.500 20.500 9Z"/>'), plus: ic('<path d="M12 6v12M6 12h12"/>'), eye: ic('<path d="M3 12c3-5 6-6.500 9-6.500S18 7 21 12c-3 5-6 6.500-9 6.500S6 17 3 12Z"/><circle cx="12" cy="12" r="2.600"/>') };

const labels = { say: '台词', act: '动作', think: '心声' };
const HUES = 6; // 名牌颜色数，和 meet.css 对应
const ways = { novel: '长文', stage: '对戏' };
const button = (action, text, attr = '') => `<button type="button" data-m="${action}" ${attr}>${text}</button>`;
const pressed = value => `aria-pressed="${!!value}"`;

export const prose = (value, mine = false) => `<div class="lv-prose${mine ? ' lv-mineink' : ''}">${String(value ?? '').split(/\n+/).filter(Boolean).map(t => `<p>${esc(t)}</p>`).join('')}</div>`;
/** 对戏里各人的颜色：按这次见面里出场的先后排，同一个名字一直是同一色。TA 固定第一色。 */
export function castOf(segments, lead) {
    const names = [lead, ...segments.flatMap(x => (x.stage?.reply ?? []).filter(item => item.kind === 'turn').map(item => item.name))];
    return new Map([...new Set(names)].map((name, i) => [name, i < HUES ? i : 1 + (i - 1) % (HUES - 1)]));
}
const beat = (b, mine) => `<span class="lv-${esc(b.kind)}">${b.kind === 'act' ? `（${esc(b.text)}）` : esc(b.text)}${mine && b.kind === 'think' ? '<small> · 仅自己可见</small>' : ''}</span>`;
export function turns(items, mine, cast) {
    return items.map(x => {
        if (x.kind === 'scene') return `<p class="lv-slate">${esc(x.time)}　${esc(x.place)}</p>`;
        if (x.kind === 'env') return `<p class="lv-env">${esc(x.text)}</p>`;
        const quiet = !mine && x.beats.every(b => b.kind === 'think');
        return `<section class="lv-turn${mine ? ' lv-me' : ''}${quiet ? ' lv-quiet' : ''}"${mine ? '' : ` data-hue="${cast?.get(x.name) ?? 0}"`}>${mine ? '' : `<h2>${esc(x.name)}</h2>`}<p>${x.beats.map(b => beat(b, mine)).join(' ')}</p></section>`;
    }).join('');
}
const run = r => r.kind === 'text' ? esc(r.text) : `<span class="lv-n${r.kind}">${esc(r.text)}</span>`;
/** 酒馆正文按手机小说页排：对白、心理、强调各有颜色，手机消息单独成条。 */
export const story = value => `<div class="lv-prose">${novelParas(value).map(x => x.kind === 'rule' ? '<hr>'
    : x.kind === 'phone' ? `<p class="lv-nphone"><small>${esc(x.who)}　${esc(x.time)}</small>${esc(x.text)}</p>`
        : `<p class="lv-n${x.kind}">${x.runs.map(run).join('')}</p>`).join('')}</div>`;
const folds = extras => extras?.length ? `<div class="lv-nextras">${extras.map(x => `<details><summary>${esc(x.title)}${I.next}</summary><p>${esc(x.text)}</p></details>`).join('')}</div>` : '';
function segment(x, cast) {
    return (x.stage ? turns(x.stage.user, true) + turns(x.stage.reply, false, cast) : prose(x.userText, true) + story(x.display) + folds(x.extras))
        + (x.capsule ? `<details class="lv-mcap"><summary>${I.cap}${esc(Array.from(x.capsule).length > 13 ? Array.from(x.capsule).slice(0, 12).join('') + '…' : x.capsule)}</summary><p>${esc(x.capsule)}</p></details>` : '');
}

export function createMeetView(context, weather) {
    const { el, ctx, data, ui, api, id, lifeId, card, who, s, page, win, agreements, stage } = context;
    const { photo } = weather;
    const sync = weather.motion(el, ctx);
    weather.watchWeather(el, ctx);
    const find = sel => page.querySelector(sel);
    const active = () => s.sessionId || card;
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
        if (!res.ok || !stockSkies(await res.json()) || context.gone) return;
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
        return `<div class="lv-beforebody"><small>今天 ${esc(s.time)}${skyInfo(s.sky)?.[1] ? '，' + skyInfo(s.sky)[1] : ''}</small><h1>去见${esc(who.remark || who.name)}</h1>
        <div class="lv-places">${context.places.map((v, i) => button('place:' + i, esc(v), pressed(!s.other && s.place === v))).join('')}${button('other', '别处', pressed(s.other))}</div>
        ${s.other || !context.places.length ? `<input class="lv-mplace" maxlength="40" aria-label="见面地点" placeholder="在哪里见？" value="${esc(s.place)}">` : ''}
        <div class="lv-ways">${Object.entries(ways).map(([k, v]) => button('way:' + k, `<b>${v}</b><span>${k === 'novel' ? '写成小说，一次一段' : '一人一句，你演自己'}</span>`, pressed(k === s.way))).join('')}</div>
        ${!stage() && api.route ? '<p>' + (dedicated ? '由酒馆的主 API 按你的预设写，会比对戏慢。' + (who.cardAvatar ? '' : 'TA 还没有角色卡，进去时自动建一张「Live 角色」。') : '用手机档案和对话线路写长文。') + '</p>' : ''}
        ${data.capabilities?.localNovel && !dedicated && !stage() ? `<div class="lv-places" aria-label="篇幅">${[400, 800, 1500].map(n => button('length:' + n, '约 ' + n + ' 字', pressed(n === s.length))).join('')}</div>` : ''}
        ${agreements.length ? `<details><summary class="lv-bring"><small>带去</small>${esc(agreements[0].text)}${I.next}</summary>${agreements.map(a => `<p>${esc([a.whenText, a.whereText, a.text].filter(Boolean).join(' · '))}</p>`).join('')}</details>` : ''}
        <div class="lv-skyrow">${skyrow()}</div></div>
        <footer class="lv-go">${note()}${button('enter', s.busy ? '正在翻页…' : '翻开这一页')}</footer>`;
    }
    function pen() {
        if (card) return '';
        if (s.recovery && !s.busy) return `<footer class="lv-pen">${note()}上次见面中断了<div class="lv-mtools">${button('rollback', '接着写')}${button('return', '放弃这一轮并返回')}</div></footer>`;
        if (s.busy) return `<footer class="lv-pen">${s.writing && !stage() ? '<p class="lv-mwait">长文写得久，常要一两分钟。可以先去别的页面，写好了会留在这里。</p>' : ''}<div class="lv-mtools">${s.writing ? '正在写…' + button('stop', '停止') : s.leaving ? '正在收好这次见面…' : '请稍候…'}</div></footer>`;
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
        const html = list.map(x => segment(x, castOf(list, who.name))).join('') + excerpt + versions + pending;
        return stage() ? `<div class="lv-play">${html || `<p class="lv-slate">${esc(s.place || '见面')}</p>`}</div>`
            : `<div class="lv-read"><div class="lv-mchapter"><small>${esc(s.date)}　${esc(s.time)}</small><h1>${esc(s.place || '见面')}</h1></div><div class="lv-mpaper">${html}</div></div>`;
    }
    const reader = () => find('.lv-play,.lv-read,.lv-beforebody');
    const near = box => box.scrollHeight - box.clientHeight - box.scrollTop < 48;
    function paint(scroll = '') {
        if (context.gone) return;
        const old = reader(), top = old?.scrollTop || 0, x = find('.lv-skyrow')?.scrollLeft || 0;
        const follow = scroll === 'end' || (scroll === 'follow' && old && near(old));
        const prev = find('.lv-scene'), row = find('.lv-skyrow');
        const keep = prev?.dataset.sky === s.sky;
        page.dataset.think = s.think ? 'on' : 'off';
        page.dataset.large = s.large ? 'yes' : 'no';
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
        if (find('.lv-stream')) find('.lv-stream').textContent = context.shown || s.partial || '';
        sync();
    }
    function stream() {
        if (context.gone || !s.writing) return;
        const out = find('.lv-stream');
        if (!out) return;
        const box = reader(), follow = near(box);
        context.shown = context.target.slice(0, context.shown.length + Math.max(1, Math.ceil((context.target.length - context.shown.length) / 12)));
        out.textContent = context.shown;
        if (follow) box.scrollTop = box.scrollHeight;
        context.frame = context.shown === context.target ? null : win.requestAnimationFrame(stream);
    }
    ctx.on('lifeMeet:text', e => {
        if (card || e.sessionId !== s.sessionId || !s.writing) return;
        context.target = s.partial = e.text;
        if (!context.frame) context.frame = win.requestAnimationFrame(stream);
    });
    return { find, paint, restock };
}
