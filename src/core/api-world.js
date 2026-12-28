import { setFace } from './avatar/state.js';
// api 子模块：世界 / 时钟 / 天气 / 纪念日 / 用户状态 / 预算 / 日程 / 软小结 / 纪事开关。
import { getUnsummarizedMessages, summarizeThread } from '../memory/soft-summary.js';
import { safeImageSrc } from '../media/sanitize.js';
import { getBudgetStatus } from '../realtime/budget.js';
import { ensureCalendarAnchor, resolvePhoneClock, resolveZoneParts, upcomingAnniversaries } from '../realtime/clocks.js';
import { makeId } from '../storage/schema.js';
import { LiveError } from './errors.js';
import { netOf } from './net-name.js';
import { readStoryForContact, lifeWorld, resolveContactWorld, setLifePeople } from './contact-world.js';
import { weatherRecord } from '../realtime/story-weather.js';
import { sameStoryChat, storyChatKey } from './story-chat-key.js';
import { collectStoryPlaces } from '../memory/story-places.js';

export function createWorldApi(ctx) {
    const { host, store, kernel, clock, bus, subApi, weather, scheduler, getSettings, getComposedState, storyNow, offsetMinutes } = ctx;

    const foreignWeatherContext = new Map();
    function weatherContext(contactId) {
        const view = getComposedState();
        const contact = view.contacts[contactId] ?? null;
        const world = contact ? resolveContactWorld(contact, view, host.getChatId?.(), store.getPhoneState()) : null;
        const homeId = storyChatKey(contact?.homeChat);
        const story = world?.inHome ? storyNow() : foreignWeatherContext.get(homeId) ?? null;
        return { contact, world, story };
    }

    return {
        getDossierContext: () => { const s = getComposedState(); return { appData: s.appData, cardFiles: s.cardFiles, storyHome: s.storyHome }; },
        getWorldState: () => { const s = getComposedState(); return { worldMode: s.worldMode, routineEnabled: s.routineEnabled, calendarAnchor: s.calendarAnchor, user: s.user, clock: ctx.lifeMeet?.frozen(store.getLifeId()) ?? clock.now() }; },
        /** 这段人生里大家的时间与作息；剧情手机里返回 null。asked：开局那句「要不要主动找你」答过没有。 */
        getLifeWorld() {
            const id = store.getLifeId();
            if (id == null) return null;
            const chat = store.getChatState();
            return { ...lifeWorld(chat, store.getPhoneState()?.contacts), asked: !!chat?.modeChosen };
        },
        async updateChatWorld(patch = {}) {
            const lifeId = store.getLifeId();
            const chatId = host.getChatId?.();
            if (lifeId == null && chatId == null) throw new LiveError('rejected', '当前没有打开的聊天');
            const now = ctx.lifeMeet?.frozen(store.getLifeId()) ?? clock.now();
            if (lifeId === 'brain') patch = { ...patch, worldMode: 'parallel', calendarAnchor: null };
            const storyTime = lifeId === 'brain' ? '' : storyNow().time;
            const home = host.getHomeChatRef?.();
            const profileKey = storyChatKey(home);
            const out = await store.mutateChat(s => {
                if (lifeId == null && !sameStoryChat(home, host.getHomeChatRef?.())) throw new LiveError("rejected", "正文已切换");
                if (lifeId != null && !s.modeChosen && patch.worldMode === undefined) s.worldMode = lifeWorld(s, store.getPhoneState().contacts).worldMode === 'parallel' ? 'parallel' : 'co_world';
                for (const k of ['worldMode', 'routineEnabled', 'calendarAnchor', 'modeChosen', 'lastMeetAnchor']) {
                    if (patch[k] !== undefined) s[k] = structuredClone(patch[k]);
                }
                if (s.worldMode === 'co_world' && !s.calendarAnchor) {
                    s.calendarAnchor = ensureCalendarAnchor(s.calendarAnchor, { storyTime, now, offsetMinutes });
                }
                if (s.worldMode === 'story_attached' && patch.routineEnabled === undefined) s.routineEnabled = false;
                return { worldMode: s.worldMode, routineEnabled: s.routineEnabled, calendarAnchor: s.calendarAnchor, modeChosen: s.modeChosen, lastMeetAnchor: s.lastMeetAnchor };
            }, chatId);
            await store.mutatePhone(p => {
                // 人生里没有正文可跟：改一次，这段人生的每一位都跟着变。
                if (lifeId != null) return setLifePeople(p, patch);
                p.chatProfiles[profileKey] = {
                    worldMode: out.worldMode,
                    routineEnabled: !!out.routineEnabled,
                    calendarAnchor: out.calendarAnchor ? structuredClone(out.calendarAnchor) : null,
                    charName: home?.charName ?? p.chatProfiles[profileKey]?.charName ?? '',
                };
            });
            scheduler.syncHeartbeat();
            bus.emit('world:changed', { chatId, ...out });
            return out;
        },
        getUserProfile() {
            const { name, defaultAvatar } = ctx.me();
            const { user } = getComposedState(), customAvatar = safeImageSrc(user?.avatar ?? '');
            return {
                name: name || '我',
                netName: netOf(user),
                avatar: customAvatar || defaultAvatar,
                customAvatar,
                defaultAvatar,
            };
        },
        async setUserAvatar(raw) {
            const rawStr = String(raw ?? '').trim();
            const clean = rawStr ? safeImageSrc(rawStr) : '';
            if (rawStr && !clean) throw new LiveError('rejected', '头像格式不支持，请使用本地图片、站内路径或 HTTPS 图片链接');
            if (store.getLifeId() == null && ctx.floor?.status().gated) {
                await ctx.floor.setAvatar('me', clean);
                bus.emit('world:changed', { userAvatar: clean });
                return clean;
            }
            const face = store.getPhoneState()?.user?.avatar ?? '';
            await store.mutatePhone(p => {
                if (face !== clean) setFace(p.user, clean, clock.now(), false);
            });
            if (clean && clean !== face) bus.emit('feats:did', { act: 'face' });
            bus.emit('world:changed', { userAvatar: clean });
            return clean;
        },
        async setUserStatus(status) {
            const now = ctx.lifeMeet?.frozen(store.getLifeId()) ?? clock.now();
            const clean = String(status ?? '').trim().slice(0, 60);
            await store.mutatePhone(p => { p.user = { ...(p.user ?? { displayName: '我' }), status: clean, statusAt: now }; });
            bus.emit('world:changed', { userStatus: clean });
            return clean;
        },
        async setUserLocation({ city, source = 'manual' } = {}) {
            const { city: before = '', source: from = 'unset' } = getSettings().location ?? {};
            const next = { city: before, source: from };
            if (city !== undefined) next.city = String(city ?? '').trim().slice(0, 40);
            if (source) next.source = source;
            await store.patchSettings({ location: next });
            bus.emit('weather:changed', { city: next.city });
            bus.emit('world:changed', { location: next });
            return next;
        },
        async getWeather({ contactId = null, force = false } = {}) {
            const context = weatherContext(contactId);
            if (kernel.isEnabled() && context.world?.worldMode === 'story_attached' && !context.world.inHome && context.contact.homeChat) {
                context.story = (await readStoryForContact(host, context.contact, getSettings().rules.storyHistory, ctx.floorAdjust)).story;
                foreignWeatherContext.set(storyChatKey(context.contact.homeChat), { time: context.story.time });
            }
            return weather.getDualWeather({ ...context, force });
        },
        getCachedWeather: contactId => weather.getCachedWeather(weatherContext(contactId)),
        async setContactWeather(contactId, { type, climateCity, manual } = {}) {
            kernel.guard();
            const record = manual ? weatherRecord(manual) : null;
            if (manual && !record) throw new LiveError('rejected', '请填写天气与整数温度，最低温 ≤ 气温 ≤ 最高温。');
            await store.mutatePhone(p => {
                kernel.guard();
                const c = p.contacts[contactId];
                if (!c?.city) throw new LiveError('not_found', '请先在通讯录设置角色所在城市。');
                if (['现实', '历史', '虚构'].includes(type)) c.cityType = type;
                if (climateCity !== undefined) c.climateCity = String(climateCity).trim().slice(0, 40);
                if (record) c.manualWeather = record;
                else delete c.manualWeather;
            });
            bus.emit('weather:changed', { contactId });
        },
        async getLocationChoices(contactId) {
            const { contact, world, story } = weatherContext(contactId);
            if (!contact) return [];
            const context = story ?? (kernel.isEnabled() && !world.phoneOnly && contact.homeChat
                ? (await readStoryForContact(host, contact, getSettings().rules.storyHistory, ctx.floorAdjust)).story : null);
            return collectStoryPlaces(contact, context);
        },
        locateForMessage: ctx.locateForMessage,
        detectUserCityByIp: opts => weather.detectCityByIp(opts),
        /**
         * 手机上的钟。传 contactId 时按该联系人的世界走（纯手机好友永远是自己的同世 / 平行钟）；
         * 没打开任何聊天、也没指定联系人时没有正文可依，按现实时钟走（不显示空白的故事时间）。
         */
        getClockState(chatId = host.getChatId?.(), { contactId } = {}) {
            const v = getComposedState(chatId);
            const contact = contactId ? v.contacts?.[contactId] : null;
            let world = { worldMode: v.worldMode, calendarAnchor: v.calendarAnchor };
            if (contact) world = resolveContactWorld(contact, v, chatId, store.getPhoneState());
            else if (chatId == null) world = { worldMode: 'co_world', calendarAnchor: null };
            const storyTime = world.worldMode === 'story_attached' ? storyNow().time : '';
            const info = resolvePhoneClock({ worldMode: world.worldMode, calendarAnchor: world.calendarAnchor ?? null, storyTime, now: ctx.lifeMeet?.frozen(store.getLifeId()) ?? clock.now(), offsetMinutes });
            return { ...info, upcomingAnniversaries: upcomingAnniversaries(v.anniversaries, info.dateStr, 7), anniversaries: v.anniversaries };
        },
        async addAnniversary({ title, date } = {}) {
            const cleanTitle = String(title ?? '').trim().slice(0, 40);
            const cleanDate = String(date ?? '').trim();
            if (!cleanTitle) throw new LiveError('rejected', '纪念日名称不能为空');
            if (!/^(\d{4}-)?\d{1,2}-\d{1,2}$/.test(cleanDate)) throw new LiveError('rejected', '日期格式须为 YYYY-MM-DD 或 MM-DD');
            const item = { id: makeId('ann', clock.now()), title: cleanTitle, date: cleanDate };
            await store.mutatePhone(p => { p.anniversaries ??= []; p.anniversaries.push(item); });
            bus.emit('world:changed', { anniversary: item });
            return item;
        },
        async removeAnniversary(id) {
            await store.mutatePhone(p => { p.anniversaries = (p.anniversaries ?? []).filter(a => a.id !== id); });
            bus.emit('world:changed', { removedAnniversaryId: id });
        },
        tick: now => scheduler.tick(now),
        getBudgetStatus() {
            const dateStr = resolveZoneParts(clock.now(), { offsetMinutes }).dateStr;
            return getBudgetStatus({ phone: store.getPhoneState(), settings: getSettings(), dateStr });
        },
        getSchedule: contactId => getComposedState().schedules?.[contactId] ?? null,
        getPlannedMessages: contactId => {
            const list = getComposedState().plannedMessages ?? [];
            return contactId ? list.filter(m => m.contactId === contactId) : list;
        },
        summarizeNow(contactId, opts = {}) {
            const brain = getComposedState().contacts[contactId]?.isBrain;
            return summarizeThread({
                threadId: contactId, store, getState: getComposedState, subApi, kernel, clock, getSettings, bus, offsetMinutes,
                ...opts,
                ...(brain && { store: store.scoped('brain'), getState: () => getComposedState(null, 'brain') }),
            });
        },
        hasUnorganizedMessages() {
            const v = getComposedState();
            return Object.entries(v.threads ?? {}).some(([tid, t]) => v.contacts[tid] && getUnsummarizedMessages(t).length >= 4);
        },
        async toggleChronicleForStory(chronicleId, allowed) {
            const chatId = host.getChatId?.();
            let updated = null;
            await store.mutatePhone(p => {
                const chr = p.chronicles.find(c => c.id === chronicleId);
                if (chr) { chr.parallelAllowedInStory = !!allowed; updated = structuredClone(chr); }
            });
            if (!updated && chatId != null) {
                await store.mutateChat(s => {
                    const chr = (s.chronicles ?? []).find(c => c.id === chronicleId);
                    if (chr) { chr.parallelAllowedInStory = !!allowed; updated = structuredClone(chr); }
                }, chatId);
            }
            if (!updated) throw new LiveError('unknown', '找不到这条手机纪事');
            bus.emit('chronicle:changed', { chronicleId, status: updated.status });
            return updated;
        },
    };
}
