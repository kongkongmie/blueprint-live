// 空明手札 · 早晨一页：日期做标题，下面几段短短的，左边一列小字是栏目，没内容的栏目不出现；最底下是主脑写的几句。
import { btn, esc, go, heading, icon } from '../parts.js';
import { offNote, openBrain, showError, wire } from './shared.js';

/** 主屏上午那一行；看过当天那页就不再出现。 */
export const morningRow = ({ data }) => (data.morning?.offer() ? go('morning', `今天的一页${icon('right', 13)}`, 'lv-morningrow') : '');

const LETTERS = { coming: item => ['的信在路上', `${item.when}到`], waiting: () => ['的信到了门口', '过去就能收'], landed: () => ['的信到了', '还没拆'], postcard: () => ['寄来了明信片', '还没看'], diary: () => ['把日记还回来了', '还没翻开'], 'diary-coming': () => ['要还日记', '今天'] };
const RUNS = 5; // 昨晚找你的人太多时只先列几位

export function morning(el, ctx, route) {
    const { data, ui } = ctx, fromBrain = route.path.split('/')[1] === 'brain';
    let shown = '', all = false, view;

    const note = (...parts) => { const text = parts.filter(Boolean).map((part, i, all) => `<span>${esc(part)}${i < all.length - 1 ? ' ·' : ''}</span>`).join(' '); return text ? `<small>${text}</small>` : ''; };
    /** 今天这页上的每一行点得过去；翻旧页时只是字。 */
    const line = (key, i, html) => `<li>${shown ? `<div>${html}</div>` : btn(`visit:${key}:${i}`, html)}</li>`;
    const plan = (item, soon) => `<b>${soon ? `<i>${esc(item.day)}</i>` : ''}${esc(item.text)}</b>${note(item.when, item.where, item.who && `和${item.who}`, item.life)}`;
    const night = item => `<b>${esc(item.who)}</b><q>${esc(item.text)}</q>${note(item.when, item.count > 1 && `${item.count} 条`, item.life)}`;
    const letter = item => { const [does, when] = (LETTERS[item.type] ?? LETTERS.coming)(item); return `<b>${esc(item.who)}${does}</b>${note(when, item.life)}`; };
    const part = (title, html) => (html ? `<section><h2>${title}</h2><ul>${html}</ul></section>` : '');

    function wordsHTML() {
        if (view.words.length) {
            return `<section class="lv-morningwords">${view.words.map(text => `<p>${esc(text)}</p>`).join('')}<footer>${esc(view.by)}</footer></section>
                ${shown || !ctx.isEnabled() ? '' : `<p class="lv-morningtune"><span>以后</span>${btn('tune:more', '多说点', 'lv-link')}${btn('tune:less', '少说点', 'lv-link')}</p>`}`;
        }
        if (shown || !ctx.isEnabled()) return '';
        if (view.busy) return `<p class="lv-morningask" role="status"><span>${esc(view.by)}正在写…</span>${btn('cancel', '先不写了', 'lv-link')}</p>`;
        const settings = data.capabilities?.localTools ? '<button type="button" class="lv-btn lv-link" data-local-book="lines">去接线路</button>' : go('settings', '去设置线路', 'lv-link');
        return `<p class="lv-morningask">${btn('write', view.error ? '再请一次' : `请${esc(view.by)}写几句`, 'lv-paperbtn')}${view.error ? `<span role="status">${esc(view.error.message)}</span>${view.error.kind === 'unconfigured' ? settings : ''}` : ''}</p>${view.hidden ? `<p class="lv-morningtune"><span>页上各段人生的事，${esc(view.by)}现在看不到。</span>${btn('let', '让 TA 看', 'lv-link')}</p>` : ''}`;
    }
    function paint() {
        view = (shown && data.morning.page(shown)) || data.morning.today();
        if (view.date !== shown) shown = '';
        const { weather } = view, top = el.querySelector('.lv-morning')?.scrollTop ?? 0;
        const nights = all ? view.night : view.night.slice(0, RUNS), rest = view.night.length - nights.length;
        const past = data.morning.past();
        const back = [...(shown ? [{ date: '', name: '今天' }] : []), ...past.filter(page => page.date !== shown).map(page => ({ date: page.date, name: `${page.month}.${page.day}` }))];
        el.innerHTML = `${heading({ ...(fromBrain ? { backAction: 'brain' } : {}), title: '', mode: ctx.theme.mode })}<article class="lv-folio lv-scroll lv-morning">${offNote(ctx)}
            <header><h1>${view.month} 月 ${view.day} 日</h1><p>${[view.weekday, ...view.notes].map(text => `<span>${esc(text)}</span>`).join('')}</p>
            ${weather ? `<p>${[weather.city, weather.text, `${weather.lo}° 到 ${weather.hi}°`].map(text => `<span>${esc(text)}</span>`).join('')}</p>` : ''}</header>
            ${part('今天', view.today.map((item, i) => line('today', i, plan(item))).join(''))}
            ${part('快到了', view.soon.map((item, i) => line('soon', i, plan(item, true))).join(''))}
            ${part('昨晚', nights.map((item, i) => line('night', i, night(item))).join('') + (rest > 0 ? `<li>${btn('all', `还有 ${rest} 位`, 'lv-link')}</li>` : ''))}
            ${part('路上', view.mail.map((item, i) => line('mail', i, letter(item))).join(''))}
            ${wordsHTML()}
            ${back.length ? `<nav aria-label="翻看前几页"><span>前几页</span>${back.map(page => btn('turn:' + page.date, page.name, 'lv-link')).join('')}</nav>` : ''}</article>`;
        el.querySelector('.lv-morning').scrollTop = top;
    }

    async function visit(arg) {
        const [key, i] = arg.split(':'), item = view[key]?.[+i];
        if (!item) return;
        if (item.lifeId === 'brain') return openBrain(ctx, 'list');
        try {
            if (data.context.get().lifeId !== item.lifeId) await data.context.enterLife(item.lifeId);
            if (item.type?.startsWith('diary')) return ui.navigate('diary/' + item.contactId);
            if (key === 'mail') return ui.navigate(item.letterId ? 'mail/' + item.letterId : 'mail');
            ui.navigate(item.contactId ? 'chat/' + item.contactId : 'home');
        } catch (error) { showError(ctx, error); }
    }

    paint();
    ui.onRefresh(paint);
    ui.onLeave(data.on('morning:changed', paint));
    wire(el, {
        visit,
        brain: () => openBrain(ctx, 'list'),
        all: () => { all = true; paint(); },
        turn: date => { shown = date; paint(); el.querySelector('.lv-morning').scrollTop = 0; },
        write: () => data.morning.write().catch(() => {}), // 没写成的原因留在页上
        cancel: () => data.morning.cancel(),
        let: async () => {
            try { await data.brain.update({ archives: true }); paint(); ui.toast('好，TA 看得到了。主脑资料里能关'); } catch (error) { showError(ctx, error); }
        },
        tune: async way => {
            try {
                const { moved } = await data.morning.tune(way === 'more');
                ui.toast(moved ? `记下了，下次${way === 'more' ? '多' : '少'}说一点` : way === 'more' ? '已经是最多的一档了' : '已经是最少的一档了');
            } catch (error) { showError(ctx, error); }
        },
    });
    void data.morning.open();
    void data.morning.weather().catch(() => {});
}
