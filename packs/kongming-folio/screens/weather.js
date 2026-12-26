// 空明手札 · 双城天气（转正 App）：双城对比 / 分城切换、分时预报、缓存过期提示与平行陪伴引导。
import { weatherSourceLabel, shownName } from '../../../src/apps/kit.js';
import { buildWeatherView } from '../../../src/apps/weather-view.js';
import { btn, empty, engraving, esc, go, heading, icon } from '../parts.js';
import { intro, offNote, showError, wire } from './shared.js';

function cityCardHTML(title, rec, city, source = 'live', storyDay = '') {
    if (!city) return '';
    if (!rec) {
        const reason = source === 'story' ? (storyDay ? '还没有当天的天气，点「刷新天气」查一次，或手动填写。' : '等待正文提供故事日期，也可手动填写。') : '暂时拿不到天气数据，请稍后再试。';
        return `<section class="lv-weathercard"><div><small>${esc(weatherSourceLabel[source])} · ${esc(city)}</small><h2>—°</h2><p>${esc(reason)}</p></div>${engraving('cloud')}</section>`;
    }
    const cur = rec.current;
    const hourlyHTML = rec.hourly.length
        ? `<div class="lv-hourly">${rec.hourly.map(h => `<div><time>${esc(h.time)}</time>${icon(h.icon || 'weather', 16)}<b>${h.temp}°</b></div>`).join('')}</div>`
        : '';
    return `<section class="lv-weathercard"><div><small>${esc(weatherSourceLabel[rec.source])} · ${esc(rec.city)}${rec.stale ? '（离线缓存）' : ''}</small><h2>${cur.temp}°</h2><p>${esc(cur.text)} · 最高 ${cur.hi}° / 最低 ${cur.lo}°</p><p class="lv-note">${esc(title)}${rec.storyDay ? ` · ${esc(rec.storyDay)}` : ''}</p></div>${engraving(cur.icon === 'rain' ? 'rain' : 'cloud')}${hourlyHTML}</section>`;
}

function editWeather(ctx, contact, refresh) {
    const { data, ui } = ctx;
    const m = contact.manualWeather;
    const field = (name, label) => `<label class="lv-field">${label}<input name="${name}" type="number" min="-90" max="65" value="${esc(m?.[name] ?? '')}"></label>`;
    ui.sheet(`<h2>${esc(contact.city)}的天气</h2><form class="lv-formstack">
        <label class="lv-field">地点类型<select name="type">${['现实', '历史', '虚构'].map(type => `<option ${type === contact.cityType ? 'selected' : ''}>${type}</option>`).join('')}</select></label>
        <label class="lv-field">气候参照城市（选填）<input name="climateCity" maxlength="40" value="${esc(contact.climateCity ?? '')}"></label>
        <label class="lv-field">天气来源<select name="mode"><option value="auto">按故事时间自动判断</option><option value="manual" ${m ? 'selected' : ''}>手动填写</option></select></label>
        <div class="lv-formstack" data-wx-manual ${m ? '' : 'hidden'}><label class="lv-field">天气现象<input name="text" maxlength="12" value="${esc(m?.text ?? '')}" placeholder="例如 小雪"></label>
        <div class="lv-wx-temperatures">${field('temp', '气温 °C')}${field('hi', '最高 °C')}${field('lo', '最低 °C')}</div></div>
        <div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button class="lv-primary">保存天气设置</button></div></form>`, {
        ariaLabel: '设置角色天气',
        wire: (sheet, close) => {
            const form = sheet.querySelector('form');
            form.elements.mode.onchange = () => { form.querySelector('[data-wx-manual]').hidden = form.elements.mode.value !== 'manual'; };
            wire(sheet, {}, { submit: async event => {
                const submit = form.querySelector('button.lv-primary');
                if (submit.disabled) return;
                submit.disabled = true;
                const { type, climateCity, mode, text, temp, hi, lo } = Object.fromEntries(new FormData(form));
                try {
                    await data.setContactWeather(contact.id, { type, climateCity, manual: mode === 'manual' ? { text, temp, hi, lo } : null });
                    if (sheet.isConnected) close();
                    refresh();
                } catch (error) { showError(ctx, error); }
                finally { submit.disabled = false; }
            } });
        },
    });
}

export function weather(el, ctx) {
    const { data, ui } = ctx;
    let cityTab = 'both';
    const people = data.getContacts().filter(c => c.kind !== 'group');
    let contactId = people.find(c => !!String(c.city ?? '').trim())?.id ?? people[0]?.id ?? null;
    let lastResult = null;
    let loading = false;
    let requestId = 0;
    let alive = true;
    ui.onLeave(() => { alive = false; });

    const renderPage = () => {
        const v = buildWeatherView(data, { contactId, weatherResult: lastResult, cityFilter: cityTab });
        if (v.selectedContact) contactId = v.selectedContact.id;

        if (v.isParallel) {
            el.innerHTML = `${heading({ title: '天气', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll">${intro('天气笺', '双城天气')}${offNote(ctx)}${empty({ iconName: 'cloud', title: '各过各的日子', desc: '现在各自保留自己的时间与天气，不会在聊天与线下模式中混入同一世界天气。', actionHTML: go('settings', '去设置里改', 'lv-paperbtn') })}</div>`;
            wire(el, {});
            return;
        }

        const contactTabs = v.contacts.length > 1
            ? `<div class="lv-options">${v.contacts.map(c => btn(`pick-contact:${c.id}`, esc(shownName(c)), `lv-choice ${c.id === v.selectedContact?.id ? 'lv-selected' : ''}`)).join('')}</div>`
            : '';

        if (!v.hasAnyCity) {
            el.innerHTML = `${heading({ title: '天气', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll">${intro('天气笺', '双城天气')}${offNote(ctx)}${contactTabs}${empty({ iconName: 'cloud', title: '还没有设置城市', desc: '先填上你所在的城市（可在通讯录中给 TA 也设上城市），只保存城市名，不保存经纬度。', actionHTML: go('settings', '去设置定位', 'lv-paperbtn') })}<form class="lv-inlineform" data-form="quickcity"><input name="city" maxlength="40" aria-label="输入你的城市" placeholder="直接输入你的城市，例如：上海"><button class="lv-paperbtn">保存</button></form></div>`;
            wire(el, { 'pick-contact': id => { contactId = id; lastResult = null; fetchFresh(false); } }, {
                submit: async e => {
                    try {
                        const city = e.target.elements.city.value.trim();
                        if (!city) return;
                        await data.setUserLocation({ city, source: 'manual' });
                        ui.toast(`已保存城市：${city}`);
                        lastResult = null;
                        fetchFresh(true);
                    } catch (err) { showError(ctx, err); }
                },
            });
            return;
        }

        const compare = v.userCity && v.contactCity && !v.sameCity;
        const filterOpts = compare ? [['both', '双城对比'], ['me', v.userCity], ['ta', `${v.contactName || 'TA'} · ${v.contactCity}`]] : [];
        if (!compare) cityTab = 'both';

        const cards = [];
        if (cityTab === 'both' || cityTab === 'me') {
            if (v.userCity) cards.push(cityCardHTML('你的城市', v.me, v.userCity));
        }
        if ((cityTab === 'both' && !v.sameCity) || cityTab === 'ta') {
            if (v.contactCity) cards.push(cityCardHTML(v.contactName || 'TA', v.ta, v.contactCity, v.contactSource, v.storyDay));
        }

        const refreshBar = `<div class="lv-options">${filterOpts.map(([k, t]) => btn(`tab:${k}`, esc(t), `lv-choice ${cityTab === k ? 'lv-selected' : ''}`)).join('')}${btn('refresh-wx', `${icon('weather', 14)} ${loading ? '刷新中…' : '刷新天气'}`, 'lv-paperbtn')}</div>`;
        el.innerHTML = `${heading({ title: '天气', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll">${intro('天气笺', compare ? '双城天气' : '所在地天气')}${offNote(ctx)}${contactTabs}${refreshBar}${cards.join('')}${v.contactCity && v.enabled ? btn('edit-weather', '设置角色天气', 'lv-paperbtn') : ''}${!v.contactCity && v.selectedContact ? `<p class="lv-note">还没有为 ${esc(v.contactName)} 设置所在城市，可在通讯录里补充。</p>` : ''}</div>`;
        wire(el, {
            'pick-contact': id => { contactId = id; lastResult = null; fetchFresh(false); },
            tab: k => { cityTab = k; renderPage(); },
            'refresh-wx': () => { if (!loading) fetchFresh(true); },
            'edit-weather': () => editWeather(ctx, v.selectedContact, () => { lastResult = null; fetchFresh(false); }),
        });
    };

    const fetchFresh = force => {
        const id = ++requestId;
        loading = false;
        renderPage();
        if (!ctx.isEnabled() || typeof data.getWeather !== 'function') return;
        const v = buildWeatherView(data, { contactId });
        if (v.isParallel || !v.hasAnyCity) return;
        loading = true;
        renderPage();
        data.getWeather({ contactId, force }).then(res => {
            if (!alive || id !== requestId) return;
            loading = false;
            lastResult = res;
            renderPage();
        }).catch(() => {
            if (!alive || id !== requestId) return;
            loading = false;
            renderPage();
        });
    };

    fetchFresh(false);
}
