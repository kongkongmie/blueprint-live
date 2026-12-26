// 真实分享：「逛」而不是「搜」（咩咩 2026-12-16 拍板）。
// 必应实测结果与关键词基本无关（技术验证/p2/真搜实测.md），改成像真人刷手机：经酒馆定时读公开榜单 / 订阅（media/feed-sources.js），
// 存一小池真实条目；每轮回复前挑 0–3 条（2 条和聊天沾边 + 1 条「刚刷到」）给模型，模型最多转发 1 条。
// 闸门：全局总闸 + 首次明确同意 + 联系人开关 + 每日抓取次数；超时 / 失败 / 没合适的一律静默，不拖垮聊天。
// 抓取基本不阻塞回复：每轮最多在后台补 1 个过期的源，本轮先用池里现成的；池子全空时等第一个源，最多 3 秒。
// 所有好友默认都逛（咩咩 2026-12-24：一直没触发过，查出是跟剧情走的好友被挡）；时代对不上的由提示词让模型不转。
import { FEED_FORMATS, FEED_SOURCES, cleanItems, parseRss } from './feed-sources.js';
import { resolveZoneParts } from '../realtime/clocks.js';

export const SEARCH_NOTICE = '开启后，酒馆会定时读取知乎热榜、豆瓣小组、贴吧、虎扑、少数派、机核等公开榜单（每个源约一小时一次，计入每日次数），角色会挑几条转给你。聊天内容不会发出去。时政、灾难类条目默认过滤。';
const TIMEOUT_MS = 8000;
const FIRST_WAIT_MS = 3000;
const FRESH_MS = 60 * 60_000;
const KEEP_MS = 24 * 60 * 60_000;
const SHARED_MS = 7 * 24 * 60 * 60_000;

/** 真实网站 → 分享样式与显示名（只按真实域名判断，绝不冒充）。 */
const SITES = [
    [/(^|\.)xiaohongshu\.com$|(^|\.)rednote\.com$|(^|\.)xhslink\.com$/, 'xhs', '小红书'],
    [/(^|\.)weibo\.(com|cn)$/, 'weibo', '微博'],
    [/(^|\.)(x|twitter)\.com$/, 'tweet', '推特'],
    [/(^|\.)bilibili\.com$|(^|\.)b23\.tv$/, 'video', 'B站'],
    [/(^|\.)douyin\.com$/, 'video', '抖音'],
    [/(^|\.)youtube\.com$|(^|\.)youtu\.be$/, 'video', 'YouTube'],
    [/(^|\.)zhihu\.com$/, 'web', '知乎'],
    [/(^|\.)douban\.com$/, 'web', '豆瓣'],
    [/(^|\.)tieba\.baidu\.com$/, 'web', '贴吧'],
    [/(^|\.)hupu\.com$/, 'web', '虎扑'],
    [/(^|\.)sspai\.com$/, 'web', '少数派'],
    [/(^|\.)gcores\.com$/, 'web', '机核'],
    [/(^|\.)v2ex\.com$/, 'web', 'V2EX'],
    [/(^|\.)baike\.baidu\.com$/, 'web', '百度百科'],
    [/(^|\.)wikipedia\.org$/, 'web', '维基百科'],
    [/(^|\.)dianping\.com$|(^|\.)dpurl\.cn$/, 'web', '大众点评'],
    [/^mp\.weixin\.qq\.com$/, 'web', '公众号'],
    [/^(y\.)?music\.163\.com$|(^|\.)163cn\.tv$/, 'web', '网易云音乐'],
    [/(^|\.)y\.qq\.com$/, 'web', 'QQ音乐'],
    [/(^|\.)(taobao|tmall)\.com$|(^|\.)tb\.cn$/, 'web', '淘宝'],
    [/(^|\.)jd\.com$|^3\.cn$/, 'web', '京东'],
    [/(^|\.)kuaishou\.com$/, 'video', '快手'],
    [/(^|\.)xiaoyuzhoufm\.com$/, 'web', '小宇宙'],
];
export function siteInfo(url) {
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return { app: 'web', label: '网页', host: '' }; }
    for (const [re, app, label] of SITES) if (re.test(host)) return { app, label, host };
    return { app: 'web', label: host, host };
}

/** 首页、登录页、下载页这类「拿到了等于没拿到」的结果不要。 */
export function isUsefulHit(hit) {
    try {
        const u = new URL(hit.url);
        if (u.pathname.length <= 1 && !u.search) return false;
        if (/login|signin|passport|register|download|app\b/i.test(u.pathname + u.hostname.split('.')[0])) return false;
        return !/登录|下载/.test(hit.title);
    } catch { return false; }
}

// 平台名、时间虚词与口语高频词不算「话题」（否则「今天 羽毛球」会挑中「历史上的今天」，「我觉得可以」会配上任何带「可以」的帖）
const NOISE = /小红书|红书|微博|推特|推文|抖音|b站|哔哩哔哩|知乎|豆瓣|贴吧|虎扑|网页|视频|链接|今天|今日|最近|现在|最新|推荐|一下|一个|怎么|什么|可以|没有|觉得|这个|那个|我们|你们|他们|就是|还是|但是|因为|所以|不是|然后|时候|感觉|真的|知道|自己|已经|这样|那样|有点|一起|还有|不要|不会|好像|应该|如果|这么|那么|哈哈|嗯嗯|在吗/gi;

/** 文本里的话题「词块」：英文 / 数字整词 + 中文相邻两字。 */
export function topicGrams(query) {
    const clean = String(query ?? '').toLowerCase().replace(NOISE, ' ');
    const grams = new Set();
    for (const w of clean.match(/[a-z0-9]{2,}/g) ?? []) grams.add(w);
    for (const run of clean.match(/[一-龥]+/g) ?? []) {
        if (run.length === 1) continue;
        for (let i = 0; i + 1 < run.length; i++) grams.add(run.slice(i, i + 2));
    }
    return [...grams];
}

const hitText = hit => `${hit?.title ?? ''} ${hit?.summary ?? ''}`.toLowerCase();
const countHits = (grams, text) => grams.filter(g => text.includes(g)).length;
// 含虚字 / 泛动词的词块（「想换」「个相」「去露」）单独命中不算数；实词块（「复联」「相机」「露营」）命中一个就算沾边（12-16 实测调整）
const WEAK = /[个想在的了是我你他她它去要买换有和很都也就还又吧呢啊吗么这那哪些点多少会能得着过来上下里中大小不没好看说做给让把被跟对]/;

/** 词块命中是否算「沾边」：命中 ≥2 个词块，或命中 1 个实词块。 */
export function relevanceOf(grams, text) {
    const hit = grams.filter(g => text.includes(g));
    return { hits: hit.length, ok: hit.length >= 2 || hit.some(g => !WEAK.test(g)) };
}

/** 总开关开着、单独没关过的好友都行；主脑不逛。 */
export function searchAllowed({ settings, contact }) {
    const s = settings.share ?? {};
    if (!s.realSearch || s.consent !== true) return false;
    return contact?.allowWebShare !== false && contact?.id !== 'brain';
}

export function createSearchService({ host, kernel, store, getSettings, clock, offsetMinutes, random = Math.random }) {
    const today = () => resolveZoneParts(clock.now(), { offsetMinutes }).dateStr;
    const limit = () => Math.min(50, Math.max(0, Math.trunc(Number(getSettings().share?.dailySearchLimit ?? 10)) || 0));
    const gateOpen = () => { const s = getSettings().share ?? {}; return !!s.realSearch && s.consent === true; };

    /** 内置源 + 用户 / 咩咩自建的额外源（extraFeeds），去掉被关掉的。 */
    function sources() {
        const s = getSettings().share ?? {};
        const off = new Set(s.disabledFeeds ?? []);
        const extra = (s.extraFeeds ?? []).map(f => ({ id: f.id, label: f.label, url: f.url, parse: FEED_FORMATS[f.format] ?? parseRss }));
        return [...FEED_SOURCES, ...extra].filter(src => !off.has(src.id));
    }

    function status() {
        const s = getSettings().share ?? {};
        const phone = store.getPhoneState();
        const b = phone.searchBudget;
        const used = b?.date === today() ? b.used : 0;
        const cache = phone.feedCache ?? {};
        return {
            enabled: !!s.realSearch, consent: s.consent === true, used, limit: limit(), remaining: Math.max(0, limit() - used),
            notice: SEARCH_NOTICE, available: typeof host.visitUrl === 'function',
            sources: sources().map(src => ({ id: src.id, label: src.label, fetchedAt: cache[src.id]?.fetchedAt ?? 0, count: cache[src.id]?.items?.length ?? 0 })),
        };
    }

    async function reserve() {
        let ok = false;
        const date = today();
        await store.mutatePhone(p => {
            p.searchBudget ??= { date: '', used: 0 };
            if (p.searchBudget.date !== date) p.searchBudget = { date, used: 0 };
            if (p.searchBudget.used < limit()) { p.searchBudget.used++; ok = true; }
        });
        return ok;
    }

    async function fetchSource(src, signal) {
        if (!(await reserve())) return 0;
        const ctrl = new AbortController();
        const onAbort = () => ctrl.abort();
        signal?.addEventListener?.('abort', onAbort, { once: true });
        const timer = kernel.timers.setTimeout(() => ctrl.abort(), TIMEOUT_MS);
        let items = [];
        try { items = cleanItems(src.parse(await host.visitUrl(src.url, { signal: ctrl.signal, html: false }))); } catch { items = []; }
        finally { kernel.timers.clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); }
        const now = clock.now();
        await store.mutatePhone(p => {
            p.feedCache ??= {};
            const prev = p.feedCache[src.id] ?? {};
            p.feedCache[src.id] = items.length ? { label: src.label, fetchedAt: now, items } : { ...prev, label: src.label, failedAt: now };
        });
        return items.length;
    }

    let inflight = null;
    /** 补一个最久没更新的源（已过一小时才补；force 用于「刷新」按钮）。不重入，返回抓到的条数或 null。 */
    function refreshDue({ signal, force = false } = {}) {
        if (inflight) return inflight;
        if (!kernel.isEnabled() || typeof host.visitUrl !== 'function' || !gateOpen()) return Promise.resolve(null);
        const now = clock.now();
        const cache = store.getPhoneState().feedCache ?? {};
        const due = sources()
            .map(src => ({ src, at: Math.max(cache[src.id]?.fetchedAt ?? 0, cache[src.id]?.failedAt ?? 0) }))
            .filter(x => force || now - x.at >= FRESH_MS)
            .sort((a, b) => a.at - b.at)[0];
        if (!due) return Promise.resolve(null);
        inflight = fetchSource(due.src, signal).catch(() => 0).finally(() => { inflight = null; });
        return inflight;
    }

    /** 池里现成的真实条目（24 小时内抓的、7 天内没分享过的）。 */
    function pool() {
        const now = clock.now();
        const phone = store.getPhoneState();
        const shared = phone.feedShared ?? {};
        const live = new Set(sources().map(s => s.id));
        const out = [];
        for (const [id, entry] of Object.entries(phone.feedCache ?? {})) {
            if (!live.has(id) || !entry?.fetchedAt || now - entry.fetchedAt > KEEP_MS) continue;
            for (const it of entry.items ?? []) {
                if (shared[it.url] && now - shared[it.url] < SHARED_MS) continue;
                out.push({ ...it, source: id, sourceLabel: entry.label ?? id });
            }
        }
        return out;
    }

    /**
     * 挑本轮给模型看的候选：最多 2 条和聊天沾边的（见 relevanceOf）+ 1 条「刚刷到」的（优先贴人设，否则随机）。
     * 返回 [{ ref:'F1', title, summary, url, source, sourceLabel }]
     */
    function pickCandidates({ text = '', persona = '', max = 3 } = {}) {
        const items = pool();
        if (!items.length || max <= 0) return [];
        const chatGrams = topicGrams(text);
        const personaGrams = topicGrams(persona);
        const scored = items.map(it => {
            const t = hitText(it);
            const r = relevanceOf(chatGrams, t);
            return { it, chat: r.hits, near: r.ok, persona: Math.min(3, countHits(personaGrams, t)) };
        });
        const relevant = scored.filter(s => s.near)
            .sort((a, b) => (b.chat - a.chat) || (b.persona - a.persona)).slice(0, Math.min(2, max));
        const rest = scored.filter(s => !relevant.includes(s));
        let casual = null;
        if (rest.length && relevant.length < max) {
            const fond = rest.filter(s => s.persona >= 2).sort((a, b) => b.persona - a.persona);
            casual = fond[0] ?? rest[Math.floor(random() * rest.length)];
        }
        return [...relevant, ...(casual ? [casual] : [])].map((s, i) => ({ ref: `F${i + 1}`, ...s.it }));
    }

    /** 本轮候选：先用池里现成的，再在后台补一个过期的源；池子空着就先等第一个源。 */
    async function candidatesFor({ text, persona, signal } = {}) {
        if (!pool().length) {
            let timer;
            const limit = new Promise(done => { timer = kernel.timers.setTimeout(done, FIRST_WAIT_MS); });
            await Promise.race([refreshDue({ signal }), limit]);
            kernel.timers.clearTimeout(timer);
            return pickCandidates({ text, persona });
        }
        const picked = pickCandidates({ text, persona });
        refreshDue({ signal }).catch(() => {});
        return picked;
    }

    /** 主屏每日一读：沾喜好的排前面，其余随机凑满 max 条。没同意联网就是空的。 */
    async function headlines(max, { text, persona, signal } = {}) {
        if (!gateOpen()) return [];
        const first = await candidatesFor({ text, persona, signal });
        const rest = pool().filter(item => !first.some(hit => hit.url === item.url)).map(item => [random(), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
        return [...first, ...rest].slice(0, max).map((item, i) => ({ ...item, ref: `F${i + 1}` }));
    }

    /** 分享出去后 7 天内不再推同一条。 */
    async function markShared(url) {
        const now = clock.now();
        await store.mutatePhone(p => {
            p.feedShared ??= {};
            for (const [u, at] of Object.entries(p.feedShared)) if (now - at >= SHARED_MS) delete p.feedShared[u];
            p.feedShared[url] = now;
        });
    }

    return { status, sources, refreshDue, pool, pickCandidates, candidatesFor, headlines, markShared };
}
