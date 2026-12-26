import { buildWeatherView } from '../../../src/apps/weather-view.js';
import { chooseSky } from './meet-sky.js';
import { createMeetWeather } from './life-meet/meet-weather.js';
import { createMemoryCard } from './life-meet/memory-card.js';
import { createMeetView } from './life-meet/meet-view.js';
import { createMeetSession, errors } from './life-meet/meet-session.js';

const clock = (data, contactId) => data.getClockState(undefined, { contactId });

function createLifePage(weather) {
    const sessions = new WeakMap();
    return function lifePage(el, ctx, id, card) {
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
        const initial = { sky: chooseSky(options), way: 'novel', length: 800, kind: 'say', beats: [], novel: '', stage: '',
            date: now.displayDate, time: now.clock, place: '', intent: '', think: true, segments: [] };
        if (!sessions.has(data)) sessions.set(data, new Map());
        const drafts = sessions.get(data);
        const s = card ? initial : drafts.get(key) ?? initial;
        if (!card) drafts.set(key, s);
        s.repaint = paint;
        const back = () => ui.navigate('chat/' + id);
        const places = agreements.map(a => a.whereText).filter(Boolean);
        const win = el.ownerDocument.defaultView;
        const stage = () => s.way === 'stage';
        const context = {
            el, ctx, data, ui, api, id, lifeId, card, who, s, initial, drafts, key, back, stage, wx, win, agreements,
            gone: false, places, frame: undefined, target: '', shown: '',
        };
        ui.onLeave(() => { context.gone = true; delete s.repaint; win.cancelAnimationFrame(context.frame); });
        ui.onRefresh(() => {});
        el.innerHTML = '<div class="lv-meet-ui"><p role="status">正在翻页…</p></div>';
        const page = context.page = el.firstElementChild;
        const view = createMeetView(context, weather);
        function paint(scroll) { view.paint(scroll); }
        const { find, restock } = view;
        const { init, run, fail } = createMeetSession(context, paint);

        restock().catch(() => {}); // 取不到就用手边这份
        init().catch(() => {
            if (context.gone) return;
            back();
            ui.toast('暂时打不开');
        });
        page.oninput = e => {
            if (e.target.name === 'intent') s.intent = e.target.value;
            else if (e.target.matches('textarea')) {
                s[s.way] = e.target.value;
                const start = find('[data-m="start"]');
                if (start) start.hidden = !!s[s.way].trim();
                e.target.style.height = '44px';
                e.target.style.height = e.target.scrollHeight + 'px';
            } else {
                s.place = e.target.value;
                page.querySelectorAll('[data-m^="place:"]').forEach(b => b.setAttribute('aria-pressed', b.textContent === s.place));
            }
        };
        page.onclick = async e => {
            const raw = e.target.closest('[data-m]')?.dataset.m;
            if (!raw) return;
            const [a, v] = raw.split(':');
            if (a === 'back' && (!s.busy || s.writing)) return back();
            if (a === 'stop') {
                try { await api.stop({ sessionId: s.sessionId }); } catch (err) { ui.toast(errors[err.code] || '稍后再试'); }
                return;
            }
            if (s.busy) return;
            if (a === 'skies') {
                const box = find('.lv-beforebody');
                box.scrollTop = box.scrollHeight;
                find('.lv-skyrow [aria-pressed=true]')?.focus();
                return;
            }
            if (a === 'way') {
                s.error = '';
                if (s.sessionId && !card) {
                    try { await api.updateMeet({ lifeId, sessionId: s.sessionId, kind: v }); }
                    catch (err) { fail(err); return paint(); }
                }
                s.way = v;
            }
            else if (a === 'size') s.large = !s.large;
            else if (a === 'eye') s.think = !s.think;
            else if (card) return;
            else if (a === 'card-choice') s.cardChoice = v;
            else if (a === 'sky') s.sky = chooseSky({ manual: v });
            else if (a === 'place') { s.place = s.place === context.places[v] ? '' : context.places[v]; }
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
                if (a === 'length') { s.length = Number(v); return paint(); }
                if (a === 'start') {
                    if (!s.segments.length && !s[s.way].trim() && !(stage() && s.beats.length)) return run('send');
                    return;
                }
                if (a === 'send' && !s[s.way].trim() && !(stage() && s.beats.length)) return find('textarea').focus();
                return run(a);
            }
            paint();
            if (['plus', 'edit', 'kind'].includes(a)) find('textarea').focus();
        };
    };
}

function createMeetScreens() {
    const weather = createMeetWeather();
    return { lifePage: createLifePage(weather), memoryCard: createMemoryCard(weather.photo), watchWeather: weather.watchWeather };
}

export const { lifePage, memoryCard, watchWeather } = createMeetScreens();
