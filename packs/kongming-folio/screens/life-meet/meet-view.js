import { readingSize, scale, readingWindow, toggleReading } from './reading-size.js';
import { watchArt } from './illustrations.js';
import { nativeBlock, reading } from './modules.js';
import { mountFrames } from './frames.js';
import { esc } from '../../parts.js';
import { LIFT, skyInfo, skyShelf, stockSkies } from '../meet-sky.js';
import { novelParas, shownName } from '../../../../src/apps/kit.js';
import { base, online } from './meet-weather.js';

const ic = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const I = { plane: ic('<path d="M3.500 11 20.500 3.500 15.500 20l-4-6.500Zm8 2.500 9-10"/>'), back: ic('<path d="M14.5 5 8 12l6.5 7"/>'), next: ic('<path d="M9.5 5 16 12l-6.5 7"/>'), type: ic('<path d="M3 18 8 6l5 12M4.8 14h6.4M15 18l3-7 3 7M16 15.6h4"/>'), pen: ic('<path d="M12 19V5M6.5 10.5 12 5l5.5 5.5"/>'), cap: ic('<path d="M12.300 21c.200-3.500 0-6-.300-8.500M12 12.500 3.500 9C5 5.500 8 3.500 11.200 3.800L12 7.500l.8-3.700C16 3.500 19 5.500 20.500 9Z"/>'), eye: ic('<path d="M3 12c3-5 6-6.500 9-6.500S18 7 21 12c-3 5-6 6.500-9 6.500S6 17 3 12Z"/><circle cx="12" cy="12" r="2.600"/>') };

const HUES = 6; // 名牌颜色数，和 meet.css 对应
const ways = { novel: '长文', stage: '对戏' };
const button = (action, text, attr = '') => `<button type="button" data-m="${action}" ${attr}>${text}</button>`;
const pressed = value => `aria-pressed="${!!value}"`;

export const prose = (value, mine = false) => !value?.trim() ? '' : `<div class="lv-prose${mine ? ' lv-mineink' : ''}">${String(value ?? '').split(/\n+/).filter(Boolean).map(t => `<p>${esc(t)}</p>`).join('')}</div>`;
/** 对戏里各人的颜色：按这段剧情里出场的先后排，同一个名字一直是同一色。TA 固定第一色。 */
export function castOf(segments, lead) {
    const names = [lead, ...segments.flatMap(x => (x.stage?.reply ?? []).filter(item => item.kind === 'turn').map(item => item.name))];
    return new Map([...new Set(names)].map((name, i) => [name, i < HUES ? i : 1 + (i - 1) % (HUES - 1)]));
}
const beat = b => `<span class="lv-${esc(b.kind)}">${b.kind === 'act' ? `（${esc(b.text)}）` : esc(b.text)}</span>`;
/** who = 这场的联系人：名牌上换成昵称，颜色仍按本名认。 */
export const userTurns = (items, name = '') => items.filter(x => x.text?.trim()).map(({ text }) =>
    `<section class="lv-turn lv-me">${name ? `<h2>${esc(name)}</h2>` : ''}<p class="lv-say">${esc(text)}</p></section>`).join('');

const slate = (time, place) => time || place ? `<p class="lv-slate">${[time, place].filter(Boolean).map((x, i) => `<span${i || !time ? '' : ' class="lv-when"'}>${esc(x)}</span>`).join('')}</p>` : '';

// 旧对戏里的成就可能跨多行台词。只读展示，不能占用长文网页的楼层槽位。
export function turnBody(beats, playing) {
    const gap = playing ? '' : ' ';
    const blocks = [];
    let line = [];
    const flush = () => {
        if (line.length) blocks.push(`<p>${line.join(gap)}</p>`);
        line = [];
    };
    for (let i = 0; i < beats.length; i++) {
        const b = beats[i];
        if (b.kind !== 'say' || !/<成就表?>/.test(b.text)) {
            line.push(beat(b));
            continue;
        }
        let end = i;
        while (beats[end + 1]?.kind === 'say') end++;
        const raw = beats.slice(i, end + 1).map(item => item.text).join('\n');
        const say = value => value.split('\n').filter(Boolean).forEach(text => line.push(beat({ kind: 'say', text })));
        let from = 0;
        for (const match of raw.matchAll(/<(成就表?)>([\s\S]*?)<\/\1>/g)) {
            say(raw.slice(from, match.index));
            from = match.index + match[0].length;
            const text = match[2].trim();
            if (!text || /^无[。.]?$/.test(text)) continue;
            flush();
            const content = nativeBlock({ title: '成就', tag: match[1], text }, false);
            blocks.push(`<details class="lv-module" open><summary>成就</summary><div class="lv-native">${content}</div></details>`);
        }
        say(raw.slice(from));
        i = end;
    }
    flush();
    return blocks.join('');
}

function turns(items, cast, who, playing) {
    return items.map(x => {
        if (x.kind === 'scene') return slate(x.time, x.place);
        if (x.kind === 'env') return `<p class="lv-env">${esc(x.text)}</p>`;
        const quiet = x.beats.every(b => b.kind === 'think');
        return `<section class="lv-turn${quiet ? ' lv-musing' : ''}" data-hue="${cast?.get(x.name) ?? 0}"><h2>${esc(x.name === who?.name ? shownName(who) : x.name)}</h2>${turnBody(x.beats, playing)}</section>`;
    }).join('');
}
const run = r => r.kind === 'text' ? esc(r.text) : `<span class="lv-n${r.kind}">${esc(r.text)}</span>`;
/** 酒馆正文按手机小说页排：对白、心理、强调各有颜色，手机消息单独成条。 */
export const story = value => `<div class="lv-prose">${novelParas(value).map(x => x.kind === 'rule' ? '<hr>'
    : x.kind === 'phone' ? `<p class="lv-nphone"><small>${esc(x.who)}　${esc(x.time)}</small>${esc(x.text)}</p>`
        : `<p class="lv-n${x.kind}">${x.runs.map(run).join('')}</p>`).join('')}</div>`;
function segment(x, cast, who, current, writable, mine, playing) {
    return (x.stage ? userTurns(x.stage.user, mine) + turns(x.stage.reply, cast, who, playing) : prose(x.userText, true) + reading(x, story, current, writable))
        + (x.capsule ? `<details class="lv-mcap"><summary>${I.cap}${esc(Array.from(x.capsule).length > 13 ? Array.from(x.capsule).slice(0, 12).join('') + '…' : x.capsule)}</summary><p>${esc(x.capsule)}</p></details>` : '');
}

export function createMeetView(context, weather) {
    const { el, ctx, data, ui, api, id, lifeId, card, who, s, page, win, agreements, stage } = context;
    const { photo } = weather;
    const sync = weather.motion(el, ctx);
    weather.watchWeather(el, ctx);
    const find = sel => page.querySelector(sel);
    const active = () => s.sessionId || card;
    const note = () => s.error && !(s.recovery && s.error === '上次写到一半中断了') ? `<p class="lv-mnote" role="status">${esc(s.error)}</p>` : '';
    const scene = () => `<div class="lv-scene" data-sky="${s.sky}" data-shade="${skyInfo(s.sky)?.[2] ? 'night' : 'day'}" style="--lv-lift:-${active() && stage() ? 0 : LIFT[s.sky] ?? 0}%">${photo(ctx, s.sky)}</div>`;
    const header = () => `<header class="lv-meetbar">${button('back', I.back, 'aria-label="返回聊天"')}${active() ? (
        button('size', I.type, 'aria-label="阅读：字号与背景透明度"'))
        + `<div class="lv-style">${Object.entries(ways).map(([k, v]) => button('way:' + k, v, pressed(k === s.way))).join('')}</div>`
        + (stage() ? button('eye', I.eye, pressed(s.think) + ' aria-label="显示 TA 的心声"') : '')
        + (card || s.recovery ? '' : button('leave', '散场', 'class="lv-part"'))
        : ''}</header>`;
    // 初选放在首格，点选时保留原位，方便来回比较。
    const firstSky = s.sky;
    const skyrow = () => [...skyShelf()].sort((a, b) => Number(b === firstSky) - Number(a === firstSky)).map(k => button('sky:' + k, photo(ctx, k, 'loading="lazy" ') + `<span>${esc(skyInfo(k)[0])}</span>`, pressed(k === s.sky))).join('');
    // 名单到了只更新网格和画面的明暗。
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
        row.innerHTML = skyrow();
        revealSky(row);
    }
    function dress(panel) {
        if (!panel) return;
        panel.dataset.shade = skyInfo(s.sky)?.[2] ? 'night' : 'day';
        panel.style.setProperty('--lv-lift', '-' + (active() && stage() ? 0 : LIFT[s.sky] ?? 0) + '%');
    }
    function before() {
        const dedicated = api.route?.({ lifeId, contactId: id }) === 'dedicated';
        const novel = dedicated ? '蓝图预设＋酒馆主 API<br>像正文一样，一次一段' : '用手机档案和对话线路<br>写长文，一次一段';
        return `<div class="lv-beforebody"><div class="lv-meettitle"><h1>线下模式 · ${esc(shownName(who))}</h1><small>今天 ${esc(s.time)}</small></div>
        <div class="lv-ways" role="group" aria-label="写法">${Object.entries(ways).map(([k, v]) => button('way:' + k, `<b>${v}</b><span>${k === 'novel' ? novel : '短句角色扮演<br>一人一句，回得快'}</span>`, pressed(k === s.way))).join('')}</div>
        ${dedicated && !stage() && !who.cardAvatar ? '<p>TA 还没有角色卡，进去时自动建一张「Live 角色」。</p>' : ''}
        ${data.capabilities?.localNovel && !dedicated && !stage() ? `<div class="lv-lengths" aria-label="篇幅">${[400, 800, 1500].map(n => button('length:' + n, '约 ' + n + ' 字', pressed(n === s.length))).join('')}</div>` : ''}
        ${dedicated && !stage() && who.cardOriginName ? `<p>长文用哪份设定</p><div class="lv-ways lv-cardways" role="group" aria-label="长文用哪份设定">${button('card-choice:original', '<b>酒馆原卡</b><span>沿用原卡世界书</span>', pressed((s.cardChoice || who.meetCardChoice || 'original') === 'original'))}${button('card-choice:phone', '<b>手机设定</b><span>跟随手机里的改动</span>', pressed((s.cardChoice || who.meetCardChoice) === 'phone'))}</div>` : ''}
        ${agreements.length ? `<details><summary class="lv-bring"><small>带去</small><span>${esc(agreements[0].text)}</span>${I.next}</summary>${agreements.map(a => `<p>${esc([a.whenText, a.whereText, a.text].filter(Boolean).join(' · '))}</p>`).join('')}</details>` : ''}
        <h2 class="lv-skytitle">窗景</h2><div class="lv-skyrow" role="group" aria-label="窗景">${skyrow()}</div></div>
        <footer class="lv-go">${note()}${button('enter', s.busy ? '正在翻页…' : '翻开这一页')}</footer>`;
    }
    function pen() {
        if (card) return '';
        if (s.recovery && !s.busy) return `<footer class="lv-pen">${note()}<div class="lv-mtools lv-broken"><span>${s.segments.length ? '收好会留下已写好的段落。' : '还没有写好的段落。'}</span>${button('rollback', '接着写')}${s.segments.length ? button('collect', '收好并返回') + button('discard', '这次不要了') : button('discard', '不写了，返回')}</div></footer>`;
        if (s.busy) return `<footer class="lv-pen">${s.writing && !stage() ? '<p class="lv-mwait">长文写得久，常要一两分钟。可以先去别的页面，写好了会留在这里。</p>' : ''}<div class="lv-mtools">${s.writing ? '正在写…' + button('stop', '停止') : s.leaving ? '正在收好这段故事…' : '请稍候…'}</div></footer>`;
        if (s.visitOpening) return `<footer class="lv-pen">${note()}${button('start', '重试 TA 的开场')}</footer>`;
        const start = s.segments.length ? '' : button('start', stage() ? '让 TA 先开口' : '直接开始写', s[s.way].trim() ? 'hidden' : '');
        const hint = stage() ? (start ? '也可以自己先开口' : '写下台词或动作') : start ? '也可以自己写开头' : '接着写，或只说想做什么';
        return `<footer class="lv-pen">${note()}${start}<div class="lv-penrow"><textarea rows="1" aria-label="写下一段" placeholder="${hint}">${esc(s[s.way])}</textarea>${button('send', stage() ? I.plane : I.pen, 'class="lv-msend" aria-label="发出"')}</div></footer>`;
    }
    function content() {
        let list = s.segments;
        if (s.rewrite && s.writing) list = list.slice(0, -1);
        const last = list.at(-1);
        const versions = last && !card && !s.busy && !s.recovery ? `<div class="lv-versions">${button('left', I.back, last.swipeId ? 'aria-label="上一版"' : 'disabled')}<span>${last.swipeId + 1} / ${last.swipeCount}</span>${button('right', I.next, last.swipeId + 1 < last.swipeCount ? 'aria-label="下一版"' : 'disabled')}${button('add', '重写这段', 'class="lv-again"')}</div>` : '';
        const pending = s.writing ? (s.pending || '') + '<div class="lv-prose lv-stream" aria-live="off"></div>' : '';
        const excerpt = card?.capsule.excerpt ? `<p class="lv-excerpt"><small>没有整理出摘要，这一句摘自正文</small>${esc(card.capsule.text)}</p>` : '';
        const cast = castOf(list, who.name);
        const html = list.map(x => segment(x, cast, who, x === last, !card && !s.busy && !s.recovery, context.mine, stage())).join('') + excerpt + versions + pending;
        const place = s.place?.trim() || '', title = esc(place);
        if (stage()) {
            const when = [s.date, s.time].filter(Boolean).join(' · ');
            const opening = !list.length && !s.writing;
            const cover = opening ? `<div class="lv-acttitle">${I.cap}<h1>${esc(shownName(who))}</h1>${slate(when, place)}</div>` : '';
            const location = !opening && place && !list.some(x => x.stage?.reply?.some(item => item.kind === 'scene' && item.place === place)) ? slate('', place) : '';
            return `<div class="lv-play">${cover}${location}${html}</div>`;
        }
        return `<div class="lv-read"><div class="lv-mchapter"><small>${esc(s.date)}　${esc(s.time)}</small>${place ? `<h1${Array.from(place).length > 7 ? ' class="lv-longplace"' : ''}>${title}</h1>` : ''}</div><div class="lv-mpaper">${html}</div></div>`;
    }
    const reader = () => find('.lv-play,.lv-read,.lv-beforebody');
    const near = box => box.scrollHeight - box.clientHeight - box.scrollTop < 48;
    function revealSky(row) {
        const picked = row.querySelector('[aria-pressed=true]');
        if (!picked) return;
        const box = reader(), bounds = box.getBoundingClientRect(), tile = picked.getBoundingClientRect();
        if (tile.bottom > bounds.bottom) box.scrollTop += tile.bottom - bounds.bottom + 5;
        else if (tile.top < bounds.top) box.scrollTop += tile.top - bounds.top - 5;
    }
    let clearFrames, clearArt;
    ui?.onLeave(() => { clearFrames?.(); clearArt?.(); });
    function paint(scroll = '') {
        if (context.gone) return;
        const old = reader(), top = old?.scrollTop || 0;
        const follow = scroll === 'end' || (scroll === 'follow' && old && near(old));
        const prev = find('.lv-scene'), row = find('.lv-skyrow');
        const opening = find('.lv-novel .lv-mpaper:empty');
        const keep = prev?.dataset.sky === s.sky;
        page.dataset.think = s.think ? 'on' : 'off';
        page.style?.setProperty('--lv-reading', scale(s.size));
        clearFrames?.();
        clearArt?.();
        page.innerHTML = `<section class="lv-mpage lv-${active() ? s.way : 'before'}">${keep ? '<div class="lv-scene"></div>' : scene()}${header()}${active() ? content() + pen() : before()}</section>`;
        const panel = find('.lv-scene');
        if (keep) {
            dress(prev);
            panel.replaceWith(prev);
        }
        const box = reader();
        // 重绘会卸下再挂回窗景，先让浏览器记录清晰态，首段才会渐入。
        if (opening && find('.lv-novel .lv-mpaper:not(:empty)')) {
            const novel = find('.lv-novel');
            novel.classList.add('lv-unveiled');
            void novel.offsetWidth;
            novel.classList.remove('lv-unveiled');
        }
        box.scrollTop = follow ? box.scrollHeight : scroll === 'start' ? 0 : top;

        const fresh = find('.lv-skyrow');
        if (fresh && row) { // 缩略图接着用，不闪
            for (const b of row.children) b.setAttribute('aria-pressed', b.dataset.m === 'sky:' + s.sky);
            fresh.replaceWith(row);
        }
        if (fresh && !row) revealSky(fresh); // 只在刚打开时定位，之后不替用户滚动
        if (find('.lv-stream')) find('.lv-stream').textContent = context.shown || s.partial || '';
        clearFrames = mountFrames(context);
        clearArt = watchArt(context);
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
    s.size = readingSize(win);
    s.window = readingWindow(win);
    page.style?.setProperty('--lv-window', s.window / 100);
    const resize = () => toggleReading(page, win, s);
    return { find, paint, restock, resize };
}
