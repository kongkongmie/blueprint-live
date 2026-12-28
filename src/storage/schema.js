import { PROMPT_AMOUNTS } from '../memory/person-level.js';
import { validatePromptLabels } from '../memory/prompts.js';
import { notebookOptions } from '../memory/notebook-ranking.js';
import { normalizeLayouts } from '../memory/prompt-layout.js';
import { emptyFeed, feedSettings } from '../social/feed-store.js';
import { drawSettings } from '../core/draw-styles.js';
import { normalizePrivacyLock } from '../core/privacy-lock.js';
import { modelImageSettings } from '../media/model-image.js';
import { cleanBubbleCss } from '../ui/looks/own-css.js';
import { cleanBubbleDesign, cleanBubbleStyles } from '../ui/looks/bubble-recipe.js';
import { chimeSettings } from '../ui/chime/tones.js';
import { visionSettings } from '../transport/adapters/vision.js';
import { visionLineList } from '../core/vision-lines.js';
import { normalizeCardFiles, normalizeDossiers, normalizeNetDenied } from '../core/dossier/schema.js';
import { STORY_HISTORY_DEFAULTS, makeId, normalizePhoneHistoryLimit, normalizeStoryHistory } from './basics.js';

export { makeId, normalizePhoneHistoryLimit, normalizeStoryHistory };
// 默认值与规范化（对应 架构\01_数据契约.md）。缺字段用默认值补齐。

export function createDefaultMeetingSession() {
    return {
        active: false, startedAt: null, anchor: 'continue_story', injectedLines: [], intent: '',
        inferredSuggestion: null, draft: null, prevPresence: 'online', storyPending: false,
        error: '', lastMeet: null, storyRef: null,
    };
}

export function normalizeHomeChat(raw) {
    if (!raw || typeof raw !== 'object' || !raw.chatId) return null;
    const chatId = String(raw.chatId);
    const fileName = String(raw.fileName || chatId).replace(/\.jsonl$/i, '');
    return {
        chatId,
        fileName,
        avatar: String(raw.avatar ?? ''),
        ...(raw.cardId != null && raw.cardId !== '' ? { cardId: String(raw.cardId) } : {}),
        charName: String(raw.charName ?? ''),
        isGroup: !!raw.isGroup,
        groupId: String(raw.groupId ?? ''),
    };
}

export function createDefaultPhoneState() {
    return {
        schemaVersion: 2,
        user: { displayName: '我', status: '', statusAt: 0, avatar: '', personaEnabled: true },
        contacts: {},
        threads: {},
        agreements: [],
        chronicles: [],
        schedules: {},
        plannedMessages: [],
        arrivals: [],
        mail: { letters: [], drafts: {}, trips: {}, past: {}, wrote: {} },
        diary: {},
        budget: { date: '', usedCount: 0 },
        realtime: { lastTickAt: 0, lastSeenAt: 0, pendingAbsence: null },
        weatherCache: {},
        storyWeather: {},
        drawings: {}, // 生图画好的真图，按照片描述记
        anniversaries: [],
        chatProfiles: {},
        cardFiles: {}, // 手机资料的卡层：按卡存，同一张卡的开局共用
    };
}

export function createDefaultSettings() {
    return {
        schemaVersion: 1,
        developerMode: false, // 技术诊断默认关闭
        enabled: false, // 新装默认关：关掉就是零，用户自己打开
        api: { preferBlueprintSubApi: true, connectionProfileId: null, allowMainApiFallback: false, followAntiReview: true, lowReasoning: true, requestTimeoutMs: null, forceConnection: false, modelImages: modelImageSettings(), vision: visionSettings() },
        location: { city: '', source: 'unset' },
        rules: {
            onlyAddMetInStory: true,
            replyCadence: 'realistic',
            sendMode: 'queue', // 攒几句，点发送一起发
            debounceMs: 2500,
            dailyBackgroundBudget: 6,
            defaultMeetAnchor: 'continue_story',
            promptProfile: { amount: 'more' },
            storyHistory: { ...STORY_HISTORY_DEFAULTS },
            softSummaryEvery: 40,
            hotMessageLimit: 300,
            phoneHistoryLimit: 50,
            showRounds: true, // 每轮回信下面写一行用量
            bondByThem: true,
            peekSecret: true, // 查手机的备忘录里有没有「辱追备忘录」
            sendBudget: 0, // 每次最多带多少 token，0 = 不限；超了从旧消息减起，人设不动
        },
        realtime: {
            weatherEnabled: true,
            tickMs: 60_000,
            statusPresets: ['上班', '摸鱼', '加班中', '失眠', '委屈', '出门在外', '放假'],
        },
        appearance: { activePackId: 'kongming-folio', themePack: null },
        chime: chimeSettings(),
        opening: { seen: false, tried: false }, // 开场动画：放过没有、头一回是不是没等到
        feed: feedSettings(),
        draw: drawSettings(),
        privacyLock: normalizePrivacyLock(),
        installedThirdPartyApps: [],
        prompts: { allowUserEdit: false, overrides: {}, labels: {}, sets: [], layouts: normalizeLayouts(), globalChatStyle: '' },
        // 真搜：现代卡（同世）与平行陪伴默认开（咩咩 12-15）；但第一次真搜前必须用户明确同意（consent）
        share: { realSearch: true, consent: false, readLinks: true, dailySearchLimit: 10, disabledFeeds: [], extraFeeds: [] },
        stickers: { userPacks: [], order: [], disabledPackIds: [], sameNameRandom: false, includeNsfw: true, sampleSize: 20 },
        phone: createDefaultPhoneState(),
        lives: {},
        activeLifeId: null,
    };
}

export function createDefaultChatState() {
    return {
        schemaVersion: 1,
        worldMode: 'story_attached',
        routineEnabled: false,
        calendarAnchor: null,
        user: { displayName: '我', status: '', statusAt: 0 },
        modeChosen: false,
        lastMeetAnchor: null,
        realtime: { lastSeenAt: 0, pendingAbsence: null },
        meetings: {},
        contacts: {},
        pendingFriends: [],
        pendingStoryImports: [],
        groups: {},
        threads: {},
        agreements: [],
        chronicles: [],
        schedules: {},
        plannedMessages: [],
        budget: { date: '', usedCount: 0 },
        moments: [],
        feed: emptyFeed(),
        wallet: {},
        music: {},
        anniversaries: [],
        appData: { dossiers: {}, netDenied: [] }, // 手机资料：每张关系网一份；答过「不在一张网里」的
        cardCleanDismissed: false,
    };
}

export function createContact(partial) {
    if (!partial?.id || !partial?.name) throw new TypeError('联系人需要 id 与 name');
    const meetingSession = {
        ...createDefaultMeetingSession(),
        ...(partial.meetingSession && typeof partial.meetingSession === 'object' ? partial.meetingSession : null),
    };
    return {
        remark: '', signature: '', initial: '', source: 'main_card', avatar: '', avatarRuleKey: `${partial.name}`,
        personaSource: 'card', cardAvatar: '', chatVoice: '', looks: '', drawStyle: '', stickerPackIds: null, allowWebShare: null, personaCard: '', profileDeck: null, city: '', timezone: '', presence: 'online', doing: '', pinned: false, addedAt: 0, storyRecognized: true,
        relationships: { toUser: '', toOthers: {} },
        ...partial,
        homeChat: normalizeHomeChat(partial.homeChat),
        meetingSession,
    };
}

export function createThread(contactId, kind = 'dm') {
    return {
        id: contactId, kind, visibility: kind === 'dm' ? 'private' : 'public', participantIds: [contactId],
        unreadCount: 0, lastReadMsgId: null, hotMessages: [], draftMessages: [], archiveShards: [],
        softSummaryCursor: { lastMsgId: null, newMessagesSince: 0, lastSummaryDate: null }, softSummaries: [], pendingTurn: null,
    };
}

const isPlain = v => v && typeof v === 'object' && !Array.isArray(v);

/** 只递归合并普通对象；数组与标量以 raw 为准。raw 里没有的键用默认值补。 */
export function deepMerge(defaults, raw) {
    if (!isPlain(raw)) return structuredClone(defaults);
    const out = {};
    for (const key of new Set([...Object.keys(defaults), ...Object.keys(raw)])) {
        if (!(key in raw)) out[key] = structuredClone(defaults[key]);
        else if (isPlain(defaults[key]) && isPlain(raw[key])) out[key] = deepMerge(defaults[key], raw[key]);
        else out[key] = structuredClone(raw[key]);
    }
    return out;
}

export function normalizePhoneState(raw) {
    const p = deepMerge(createDefaultPhoneState(), raw);
    for (const k of ['contacts', 'threads', 'schedules', 'weatherCache', 'storyWeather', 'chatProfiles', 'diary', 'drawings']) {
        if (!isPlain(p[k])) p[k] = {};
    }
    for (const k of ['agreements', 'chronicles', 'plannedMessages', 'anniversaries', 'arrivals']) {
        if (!Array.isArray(p[k])) p[k] = [];
    }
    p.cardFiles = normalizeCardFiles(p.cardFiles);
    if (!isPlain(p.mail)) p.mail = createDefaultPhoneState().mail;
    if (!isPlain(p.user)) p.user = { displayName: '我', status: '', statusAt: 0, avatar: '' };
    if (typeof p.user.avatar !== 'string') p.user.avatar = '';
    if (!isPlain(p.budget)) p.budget = { date: '', usedCount: 0 };
    if (!isPlain(p.realtime)) p.realtime = { lastTickAt: 0, lastSeenAt: 0, pendingAbsence: null };
    for (const [id, c] of Object.entries(p.contacts)) {
        if (!isPlain(c)) { delete p.contacts[id]; continue; }
        c.homeChat = normalizeHomeChat(c.homeChat);
        if (typeof c.avatar !== 'string') c.avatar = '';
        if (!isPlain(c.meetingSession)) c.meetingSession = createDefaultMeetingSession();
    }
    for (const [id, t] of Object.entries(p.threads)) {
        if (!isPlain(t)) { delete p.threads[id]; continue; }
        if (!Array.isArray(t.archiveShards)) t.archiveShards = [];
    }
    return p;
}

export function normalizeSettings(raw) {
    const s = deepMerge(createDefaultSettings(), raw);
    s.enabled = s.enabled === true;
    s.developerMode = s.developerMode === true;
    s.api.lowReasoning = s.api?.lowReasoning !== false;
    s.api.followAntiReview = s.api?.followAntiReview === true;
    s.api.forceConnection = s.api?.forceConnection === true;
    s.api.modelImages = modelImageSettings(s.api.modelImages);
    s.api.vision = visionSettings(s.api.vision);
    s.visionLines = visionLineList(s.visionLines);
    s.visionLineId = typeof s.visionLineId === 'string' ? s.visionLineId : '';
    // 空值按实际线路取默认时限，保留用户手动指定的秒数。
    if (s.api.requestTimeoutMs != null) {
        s.api.requestTimeoutMs = Math.min(600_000, Math.max(15_000, Math.trunc(Number(s.api.requestTimeoutMs) || 300_000)));
    }
    s.chime = chimeSettings(s.chime);
    // 读档、写档、导入整机备份都经过这里，别人写的样式进不了存档。
    const look = s.appearance?.themePack?.appearance;
    if (isPlain(look)) {
        if ('bubbleCss' in look) look.bubbleCss = cleanBubbleCss(look.bubbleCss);
        if ('bubbleDesign' in look) look.bubbleDesign = cleanBubbleDesign(look.bubbleDesign);
        if ('bubbleStyles' in look) look.bubbleStyles = cleanBubbleStyles(look.bubbleStyles);
    }
    s.opening = { seen: s.opening?.seen === true, tried: s.opening?.tried === true };
    s.feed = feedSettings(s.feed);
    s.draw = drawSettings(raw?.draw);
    s.privacyLock = normalizePrivacyLock(s.privacyLock);
    s.rules.storyHistory = normalizeStoryHistory(raw?.rules?.storyHistory);
    s.rules.sendMode = raw?.rules?.sendMode === 'now' ? 'now' : 'queue';
    s.rules.debounceMs = Math.max(0, Number(s.rules.debounceMs) || 0);
    s.rules.softSummaryEvery = Math.min(200, Math.max(10, Math.trunc(Number(s.rules.softSummaryEvery) || 40)));
    s.rules.phoneHistoryLimit = normalizePhoneHistoryLimit(s.rules.phoneHistoryLimit);
    const rawHot = s.rules.hotMessageLimit;
    const numHot = rawHot === null || rawHot === undefined || rawHot === '' ? NaN : Number(rawHot);
    s.rules.hotMessageLimit = Number.isFinite(numHot) ? Math.min(1000, Math.max(100, Math.trunc(numHot))) : 300;
    const cap = Math.trunc(Number(s.rules.sendBudget) || 0);
    s.rules.sendBudget = cap > 0 ? Math.min(200_000, Math.max(3_000, cap)) : 0;
    s.rules.dailyBackgroundBudget = Math.min(30, Math.max(0, Math.trunc(Number(s.rules.dailyBackgroundBudget) || 0)));
    if (!PROMPT_AMOUNTS.includes(s.rules.promptProfile.amount)) s.rules.promptProfile.amount = 'more';
    s.realtime.tickMs = Math.max(10_000, Number(s.realtime.tickMs) || 60_000);
    s.realtime.weatherEnabled = s.realtime.weatherEnabled !== false;
    if (!Array.isArray(s.realtime.statusPresets)) s.realtime.statusPresets = createDefaultSettings().realtime.statusPresets;
    if (!isPlain(s.prompts)) s.prompts = { allowUserEdit: false, overrides: {} };
    s.prompts.labels = validatePromptLabels(s.prompts.labels);
    if (!Array.isArray(s.prompts.sets)) s.prompts.sets = [];
    else s.prompts.sets = s.prompts.sets.filter(set => isPlain(set) && typeof set.id === 'string' && typeof set.name === 'string');
    s.prompts.layouts = normalizeLayouts(s.prompts.layouts);
    s.prompts.allowUserEdit = s.prompts.allowUserEdit === true;
    if (!isPlain(s.share)) s.share = createDefaultSettings().share;
    s.share.realSearch = s.share.realSearch !== false;
    s.share.consent = s.share.consent === true;
    s.share.readLinks = s.share.readLinks !== false;
    s.share.dailySearchLimit = Math.min(50, Math.max(0, Math.trunc(Number(s.share.dailySearchLimit ?? 10)) || 0));
    s.share.disabledFeeds = Array.isArray(s.share.disabledFeeds) ? s.share.disabledFeeds.filter(x => typeof x === 'string') : [];
    // 额外内容源（如咩咩以后自建的 DailyHotApi）：只收 https、两种格式、最多 10 个
    s.share.extraFeeds = (Array.isArray(s.share.extraFeeds) ? s.share.extraFeeds : [])
        .filter(f => isPlain(f) && /^https:\/\/[^\s]+$/.test(String(f.url ?? '')) && ['rss', 'dailyhot'].includes(f.format))
        .slice(0, 10)
        .map((f, i) => ({ id: String(f.id || `extra${i + 1}`).slice(0, 32), label: String(f.label || '订阅').slice(0, 20), url: String(f.url), format: f.format }));
    if (!isPlain(s.stickers)) s.stickers = createDefaultSettings().stickers;
    for (const k of ['userPacks', 'order', 'disabledPackIds']) if (!Array.isArray(s.stickers[k])) s.stickers[k] = [];
    s.stickers.sameNameRandom = s.stickers.sameNameRandom === true;
    s.stickers.includeNsfw = s.stickers.includeNsfw !== false;
    s.stickers.sampleSize = Math.min(80, Math.max(0, Math.trunc(Number(s.stickers.sampleSize) || 20)));
    s.prompts.globalChatStyle = typeof s.prompts.globalChatStyle === 'string' ? s.prompts.globalChatStyle : '';
    const rawOverrides = isPlain(s.prompts.overrides) ? s.prompts.overrides : {};
    const cleanOverrides = {};
    for (const [id, entry] of Object.entries(rawOverrides)) {
        if (!isPlain(entry) || id.startsWith('brain_persona_')) continue; // 主脑人格由作者写定
        const item = {};
        for (const field of ['text', 'system', 'user']) {
            if (typeof entry[field] === 'string' && entry[field].trim()) item[field] = entry[field].slice(0, 12_000);
        }
        if (Object.keys(item).length) cleanOverrides[id] = typeof entry.base === 'string' ? { ...item, base: entry.base.slice(0, 16) } : item;
    }
    s.prompts.overrides = cleanOverrides;
    // 0.3.26 前默认按话题挑几条，现在默认整本都带。自己选过关键词或端点的不动。
    s.notebook = notebookOptions(s.notebook);
    s.phone = normalizePhoneState(s.phone);
    if (!isPlain(s.lives)) s.lives = {};
    s.phone.user.personaEnabled = s.phone.user.personaEnabled !== false;
    return s;
}

export function normalizeChatState(raw) {
    const s = deepMerge(createDefaultChatState(), raw);
    if (!isPlain(s.meetings)) s.meetings = {};
    if (!isPlain(s.appData)) s.appData = {};
    s.appData.dossiers = normalizeDossiers(s.appData.dossiers);
    s.appData.netDenied = normalizeNetDenied(s.appData.netDenied);
    if (!Array.isArray(s.feed?.posts)) s.feed = emptyFeed();
    return s;
}

export function deepFreeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value);
        for (const v of Object.values(value)) deepFreeze(v);
    }
    return value;
}

/** 历史分片文件名：扁平，禁止斜杠（S1 实测子目录 400）。 */
export function shardFileName(chatHash, seq) {
    const name = `bp-live-${chatHash}-${seq}.json`;
    if (!/^bp-live-[A-Za-z0-9_-]+-\d+\.json$/.test(name)) throw new TypeError(`非法分片文件名：${name}`);
    return name;
}
/** 分块须先通过容器类型校验，不能把坏档当成空设置。 */
export function validSavePart(value, key) {
    if (!isPlain(value)) return false;
    if (key !== 'main') return true;
    const optionalObject = (parent, name) => !Object.hasOwn(parent, name) || isPlain(parent[name]);
    return ['api', 'rules', 'realtime', 'appearance', 'location'].every(name => optionalObject(value, name))
        && (!value.rules || optionalObject(value.rules, 'promptProfile'));
}
