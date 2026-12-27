import { tokenize } from '../memory/output-protocol.js';
import { stripThinking } from '../memory/line-protocol.js';
import { buildTask } from '../memory/request.js';
import { reserveBudget } from './budget.js';
import { diffDateStrDays, resolvePhoneClock } from './clocks.js';

export const weatherSourceLabel = { live: '实时', story: '剧情天气', manual: '手动天气' };
export const cityKey = city => String(city ?? '').trim().toLowerCase();

import { storyChatKey } from '../core/story-chat-key.js';

export function weatherRecord(raw) {
    const text = String(raw?.text ?? '').trim().slice(0, 12);
    const [temp, hi, lo] = ['temp', 'hi', 'lo'].map(k => String(raw?.[k] ?? '').trim());
    if (!text || ![temp, hi, lo].every(value => /^-?\d{1,2}$/.test(value) && Number(value) >= -90 && Number(value) <= 65)) return null;
    if (Number(lo) > Number(temp) || Number(hi) < Number(temp)) return null;
    const icon = /雨/.test(text) ? 'rain' : /晴/.test(text) ? 'sun' : 'cloud';
    return { text, temp: Number(temp), hi: Number(hi), lo: Number(lo), icon };
}

export function contactWeatherSpec(contact, { worldMode = 'co_world', calendarAnchor, story, now, offsetMinutes } = {}) {
    const city = String(contact?.city ?? '').trim();
    if (!city) return null;
    const phoneClock = resolvePhoneClock({ worldMode, calendarAnchor, storyTime: story?.time, now, offsetMinutes });
    // 非公历也允许按正文中明确出现的「某历…月…日」缓存。无日期时等正文补齐。
    const writtenDay = /^(.{1,32}?(?:\d{1,2}日|第[\d一二三四五六七八九十]+天))/.exec(String(story?.time ?? '').trim())?.[1];
    const day = phoneClock.storyDate ?? writtenDay ?? '';
    const needsStory = ['历史', '虚构'].includes(contact.cityType)
        || (phoneClock.storyDate ? Math.abs(diffDateStrDays(phoneClock.storyDate, phoneClock.realDate)) > 3 : !!day);
    const source = contact.manualWeather ? 'manual' : needsStory ? 'story' : 'live';
    const key = day && JSON.stringify([contact.id, storyChatKey(contact.homeChat), day, cityKey(city)]);
    return { source, city, day, key, realDate: phoneClock.realDate, climateCity: contact.climateCity, manual: contact.manualWeather, story };
}

export function weatherSnapshot({ userCity, spec, cache, storyCache }) {
    const source = spec?.source ?? 'live';
    const me = Object.hasOwn(cache, cityKey(userCity)) ? cache[cityKey(userCity)] : null;
    const ta = source === 'manual' ? { city: spec.city, source, current: spec.manual, hourly: [] }
        : source === 'story' ? (spec.key ? storyCache[spec.key] ?? null : null)
        : Object.hasOwn(cache, cityKey(spec?.city)) ? cache[cityKey(spec.city)] : null;
    return describeWeather(userCity, spec, me, ta);
}

export function describeWeather(userCity, spec, me, ta) {
    const source = spec?.source ?? 'live';
    const sameCity = source === 'live' && !!userCity && cityKey(userCity) === cityKey(spec?.city);
    const brief = record => `${record.current.text} ${record.current.temp}°`;
    const parts = [];
    if (me && source === 'live') parts.push(sameCity ? `${userCity}天气：${brief(me)}` : `你所在${userCity}：${brief(me)}`);
    if (ta && (!sameCity || !me)) parts.push(`TA所在${spec.city}${source === 'live' ? '' : `（${weatherSourceLabel[source]}）`}：${brief(ta)}`);
    return { me, ta, sameCity, summary: parts.join('；'), contactSource: source, storyDay: spec?.day ?? '' };
}

export function createStoryWeather({ store, kernel, clock, bus, getSettings, subApi }) {
    const pending = new Map();
    const cached = key => store.getPhoneState().storyWeather?.[key];
    async function generate(spec) {
        const settings = getSettings(), scope = store.scoped(store.getLifeId()); // 等回信时可能换了人生，仍记回原来那段
        const budget = await reserveBudget({ store, kernel, getSettings, subApi, dateStr: spec.realDate });
        if (!budget.ok || !kernel.isEnabled()) return null;
        const story = spec.story;
        const recent = [...(story?.chatHistory ?? []).slice(-4).map(row => row.text), story?.plot, story?.scene]
            .filter(Boolean).join('\n').slice(-2_000);
        const { messages } = buildWeatherRequest(settings, spec, recent);
        let current = null;
        try {
            const reply = await subApi.request({ messages, purpose: 'live-bg', priority: 'background', manual: false });
            const line = tokenize(stripThinking(reply.text), 'weather').find(token => token.keyword === '天气')?.body;
            const [text, temp, hi, lo] = (line ?? '').split(/[｜|]/);
            current = weatherRecord({ text, temp, hi, lo });
        } catch { /* 当日留空；可以手动补写当天的天气。 */ }
        if (!kernel.isEnabled()) return null;
        const record = current ? { city: spec.city, source: 'story', storyDay: spec.day, current, hourly: [], fetchedAt: clock.now() } : null;
        await scope.mutatePhone(p => { (p.storyWeather ??= {})[spec.key] = record; });
        if (record) bus?.emit('weather:changed', { city: spec.city });
        return record;
    }
    return async spec => {
        if (!spec.key) return null;
        const record = cached(spec.key);
        if (record !== undefined) return record;
        if (!kernel.isEnabled() || !getSettings().realtime?.weatherEnabled || !subApi) return null;
        if (!pending.has(spec.key)) pending.set(spec.key, generate(spec).finally(() => pending.delete(spec.key)));
        return pending.get(spec.key);
    };
}

export function buildWeatherRequest(settings, spec, recent) {
    return buildTask(settings, 'weather', {
        source: () => `日期：${spec.day}\n地点：${spec.city}\n气候参照：${spec.climateCity || '依据设定'}\n正文近况：\n${recent}`,
        task: tpl => tpl('story_weather'),
    });
}
