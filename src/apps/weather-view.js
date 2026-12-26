// 双城天气视图模型（纯逻辑，无 DOM）：兼容同步缓存预读与异步 getWeather() 结果。
export { weatherSourceLabel } from '../realtime/story-weather.js';
import { shownName } from '../core/names.js';
import { weatherSnapshot } from '../realtime/story-weather.js';
import { resolveContactWorld } from '../core/contact-world.js';

function formatWeatherRecord(rec, fallbackCity = '') {
    if (!rec?.current) return null;
    return {
        city: rec.city || fallbackCity,
        source: rec.source || 'live',
        storyDay: rec.storyDay || '',
        timezone: rec.timezone || '',
        fetchedAt: rec.fetchedAt || 0,
        stale: !!rec.stale,
        current: {
            temp: Math.round(Number(rec.current.temp ?? 0)),
            text: String(rec.current.text || '多云'),
            icon: String(rec.current.icon || 'weather'),
            hi: Math.round(Number(rec.current.hi ?? rec.current.temp ?? 0)),
            lo: Math.round(Number(rec.current.lo ?? rec.current.temp ?? 0)),
        },
        hourly: Array.isArray(rec.hourly) ? rec.hourly.slice(0, 4).map(h => ({
            time: String(h.time ?? ''),
            text: String(h.text ?? ''),
            icon: String(h.icon ?? 'weather'),
            temp: Math.round(Number(h.temp ?? 0)),
        })) : [],
    };
}

export function buildWeatherView(data, { contactId = null, weatherResult = null, cityFilter = 'both' } = {}) {
    const s = data.getSettings();
    const world = data.getWorldState();
    const phone = data.getPhoneState?.() ?? {};
    const curChatId = data.getCurrentHomeChat?.() ?? null;
    const contacts = data.getContacts().filter(c => c.kind !== 'group');
    const contact = contacts.find(c => c.id === contactId) ?? contacts.find(c => !!String(c.city ?? '').trim()) ?? contacts[0] ?? null;
    const cw = contact ? resolveContactWorld(contact, world, curChatId, phone) : { worldMode: world.worldMode };

    const userCity = String(s.location?.city ?? '').trim();
    const contactCity = String(contact?.city ?? '').trim();
    const result = weatherResult ?? data.getCachedWeather?.(contact?.id) ?? weatherSnapshot({
        userCity, spec: contactCity ? { city: contactCity, source: 'live' } : null,
        cache: phone.weatherCache ?? {}, storyCache: {},
    });
    const { sameCity, me, ta, contactSource, storyDay, summary } = result;

    return {
        enabled: data.isEnabled(),
        worldMode: cw.worldMode,
        isParallel: cw.worldMode === 'parallel',
        userCity,
        contacts,
        selectedContact: contact,
        contactCity,
        contactName: contact ? shownName(contact) : '',
        hasAnyCity: !!(userCity || contactCity),
        sameCity,
        cityFilter: ['both', 'me', 'ta'].includes(cityFilter) ? cityFilter : 'both',
        me: formatWeatherRecord(me, userCity),
        ta: formatWeatherRecord(ta, contactCity),
        contactSource, storyDay, summary,
    };
}
