import { soundField } from './ambient/controls.js';
// 果实时间：人生首页的陪伴入口。计时、脚本、完成记录和成就都复用 stay，不另外启动请求。
import { shownName } from '../../../src/apps/kit.js';
import { btn, empty, esc, go, heading, icon, portrait } from '../parts.js';
import { pickContact, wire } from './shared.js';
import { stayPage } from './stay.js';
import { fruitArt, growthStage } from './fruit-art.js';

const available = data => data.getContacts().filter(c => c.kind !== 'group' && !c.isBrain);
const target = 'fruit-time';
const pad = n => String(n).padStart(2, '0');
const time = ms => { const n = Math.max(0, Math.ceil(ms / 1000)); return `${pad(Math.floor(n / 60))}:${pad(n % 60)}`; };
const milestones = [1, 10, 30, 100];
const basket = n => `<section class="lv-fruit-basket"><div><small>果篮</small><b>${n}<em> 颗</em></b></div><div class="lv-fruit-tray" aria-hidden="true">${Array.from({ length: Math.min(n, 5) }, () => fruitArt(3)).join('') || fruitArt(0)}${n > 5 ? '<span>+' + (n - 5) + '</span>' : ''}</div>${go('feats', icon('feats', 15) + ' 成就', 'lv-link')}</section>`;

export function fruitTime(el, ctx, route) {
    const { data, ui } = ctx, scope = data.context?.get();
    const lifeId = scope?.lifeId, hero = heading({ title: '果实时间', mode: ctx.theme.mode });
    if (scope?.type !== 'life' || !lifeId || lifeId === 'brain' || !data.stay) {
        el.innerHTML = hero + `<div class="lv-folio lv-scroll">${empty({ title: '回到人生手机', desc: '果实时间是人生里的连线陪伴。', actionHTML: go('home', '回主屏', 'lv-paperbtn') })}</div>`;
        wire(el, {}); return;
    }
    const current = () => { const s = data.stay.get(); return s?.lifeId === lifeId && s.phase !== 'ended' ? s : null; };
    const previous = data.stay.get(), same = previous?.lifeId === lifeId;
    if (route.path === target + '/session' && current() && ctx.isEnabled()) {
        return stayPage(el, ctx, current().contactId, { backPath: target, backText: '回果实时间', again: () => ui.navigate(target), fruit: true });
    }
    let contactId = same && available(data).some(c => c.id === previous.contactId) ? previous.contactId : available(data)[0]?.id;
    const { ambient, kinds, minutes: choices } = data.stay.options();
    let sound = ambient?.get().kind;
    const focusKinds = Object.entries(kinds).filter(([key]) => ['work', 'study', 'read', 'tidy', 'any'].includes(key));
    let what = same && focusKinds.some(([k]) => k === previous.what) ? previous.what : 'study';
    let minutes = same && choices.includes(previous.minutes) ? previous.minutes : 25, goal = '', busy = false, error = '', alive = true;
    const inScope = () => alive && data.context?.get()?.lifeId === lifeId;
    ui.onLeave(() => { alive = false; });
    const radio = (name, value, label, on) => `<label><input type="radio" name="${name}" value="${esc(value)}" ${on ? 'checked' : ''}><span>${esc(label)}</span></label>`;
    function paint() {
        if (!inScope()) return;
        const people = available(data), contact = people.find(p => p.id === contactId) ?? people[0];
        contactId = contact?.id;
        const active = current(), n = data.feats?.tally?.().stay ?? 0;
        const next = milestones.find(m => m > n);
        const activeContact = active && data.getContact(active.contactId);
        const wrap = html => { el.innerHTML = hero + `<div class="lv-fruit-screen lv-folio lv-scroll">${html}${basket(n)}<p class="lv-fruit-foot">${next ? `离下一枚果实成就还有 ${next - n} 颗` : '这一片果园已经很丰盛了'} · 每次完整陪伴收获一颗</p></div>`; };
        if (active && activeContact) {
            wrap(`<section class="lv-fruit-hero" data-active>${fruitArt(growthStage(active.elapsed, active.total))}<small>这颗果实还在长</small><strong data-fruit-time>${time(active.total - active.elapsed)}</strong><p>${esc(shownName(activeContact))} · ${active.paused ? '已暂停' : active.phase === 'preparing' ? '正在准备' : '一起专注中'}</p>${btn('resume', '继续专注 ' + icon('right', 16), 'lv-primary lv-fruit-start')}</section>`);
            wire(el, { resume: () => ui.navigate(target + '/session') }); return;
        }
        if (!contact) {
            wrap(empty({ title: '找一个人一起种下果实', desc: '先在通讯录添加一位联系人。', actionHTML: go('contacts', '打开通讯录', 'lv-paperbtn') })); wire(el, {}); return;
        }
        wrap(`<form class="lv-fruit-form"><section class="lv-fruit-hero">${fruitArt(0)}<small>把时间种下去</small><strong data-fruit-time>${pad(minutes)}:00</strong><p>一块安静的时间，和 TA 各忙各的。</p></section>
            <button type="button" class="lv-btn lv-fruit-person" data-act="choose" aria-label="选择陪伴联系人">${portrait(contact, '', data.getContactAvatar?.(contact.id) ?? '')}<span><small>和谁一起</small><b>${esc(shownName(contact))}</b></span>${icon('right', 17)}</button>
            <fieldset class="lv-staypick" data-four><legend>专注时长</legend>${choices.map(n => radio('minutes', n, `${n} 分`, n === minutes)).join('')}</fieldset>
            <fieldset class="lv-staypick lv-fruit-kinds"><legend>做什么</legend>${focusKinds.map(([key, text]) => radio('what', key, text, key === what)).join('')}</fieldset>
            ${soundField(ambient, sound)}
            <label class="lv-field lv-fruit-goal">这轮要做什么（可选）<input name="goal" maxlength="80" value="${esc(goal)}" autocomplete="off" placeholder="读完这一章…"></label>
            <p class="lv-stayerror" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>
            <button type="submit" class="lv-btn lv-primary lv-fruit-start" ${busy || !ctx.isEnabled() ? 'disabled' : ''}>${busy ? '正在准备…' : '开始专注 ' + icon('arrow', 17)}</button><p class="lv-fruit-foot">开始时请求一次；计时期间不会自动追加请求。</p></form>`);
        wire(el, { choose: () => pickContact(ctx, '和谁一起专注？', id => { if (!inScope() || busy) return; contactId = id; paint(); }) }, {
            input: e => { if (e.target.name === 'goal') goal = e.target.value; },
            change: e => { if (e.target.name === 'sound') sound = e.target.value; if (e.target.name === 'what') what = e.target.value; if (e.target.name === 'minutes') { minutes = Number(e.target.value); el.querySelector('[data-fruit-time]').textContent = `${pad(minutes)}:00`; } },
            submit: async () => {
                if (busy || !inScope() || !ctx.isEnabled() || !available(data).some(c => c.id === contactId)) return;
                busy = true; error = ''; paint();
                try { await data.stay.start(contactId, { sound, what, minutes, goal }); if (inScope() && ctx.isEnabled()) ui.navigate(target + '/session'); }
                catch (e) { error = e?.message ?? String(e); busy = false; if (inScope()) paint(); }
            },
        });
    }
    paint();
    let seen = current()?.id ?? '', enabled = ctx.isEnabled();
    const update = () => {
        if (!inScope() || busy) return;
        const active = current(), key = active?.id ?? '';
        if (key !== seen || ctx.isEnabled() !== enabled || (contactId && !available(data).some(c => c.id === contactId))) {
            seen = key; enabled = ctx.isEnabled(); paint(); return;
        }
        if (active) {
            const clock = el.querySelector('[data-fruit-time]'), art = el.querySelector('.lv-fruit-hero .lv-fruit-art');
            if (clock) clock.textContent = time(active.total - active.elapsed);
            if (art) art.dataset.growth = String(growthStage(active.elapsed, active.total));
        }
    };
    ui.onRefresh(update);
    // 仅这页可见且有陪伴时画倒数；计时权威仍是 stay。
    const win = el.ownerDocument.defaultView;
    let timer;
    function pulse() {
        win.clearTimeout(timer);
        if (!inScope() || !ctx.isEnabled() || !current()) return;
        update();
        timer = win.setTimeout(pulse, 1000);
    }
    pulse();
    ui.onLeave(() => win.clearTimeout(timer));
    ctx.on?.('feats:changed', () => { if (inScope() && !busy) paint(); });
    ctx.on?.('stay:changed', () => { update(); pulse(); });
}