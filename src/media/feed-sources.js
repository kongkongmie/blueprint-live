// 「逛」的内容源（咩咩 2026-12-16 拍板：真搜改成像真人一样刷榜单 / 订阅，挑一条沾边的分享）。
// 全部经酒馆核心 /api/search/visit（html:false）匿名 GET；酒馆的请求头是写死的（不带来源页），所以只收这样能拿到的源。
// 2026-12-16 本机实测可用：知乎热榜、豆瓣小组精选、贴吧热议、虎扑、少数派、机核。微博需要来源页头（经酒馆 403），
// 以后咩咩自建 DailyHotApi 时，以「extraFeeds」（format:'dailyhot'）接入即可，不改内核。
import { safeHttpUrl } from './sanitize.js';

export const decodeEntities = s => String(s ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, '') // RSS 摘要常是转义过的 HTML，反转义后再剥一次标签
    .replace(/[​-‏﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const item = (title, url, summary = '') => ({ title: decodeEntities(title), url: safeHttpUrl(String(url ?? '').replace(/&amp;/g, '&').trim()), summary: decodeEntities(summary) });
const parseJson = text => { try { return JSON.parse(String(text ?? '')); } catch { return null; } };

/** RSS 2.0 / Atom 都认（标题、链接、摘要）。 */
export function parseRss(xml) {
    const out = [];
    const s = String(xml ?? '');
    for (const m of s.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/g)) {
        const block = m[0];
        const pick = tag => new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(block)?.[1] ?? '';
        const href = /<link\b[^>]*href="([^"]+)"/.exec(block)?.[1] ?? decodeEntities(pick('link'));
        out.push(item(pick('title'), href, pick('description') || pick('summary')));
    }
    return out;
}

/** 知乎热榜。注意问题 id 超过 2^53，不能用数字 id，只从 url 字符串里取。 */
export function parseZhihu(text) {
    const j = parseJson(text);
    return (Array.isArray(j?.data) ? j.data : []).map(d => {
        const t = d?.target ?? {};
        const qid = /questions\/(\d+)/.exec(String(t.url ?? ''))?.[1];
        return qid ? item(t.title, `https://www.zhihu.com/question/${qid}`, t.excerpt) : null;
    }).filter(Boolean);
}

/** 豆瓣小组精选（网页）：标题、首段、来自哪个小组。 */
export function parseDoubanGroup(html) {
    const out = [];
    for (const m of String(html ?? '').matchAll(/<div class="channel-item">([\s\S]*?)(?=<div class="channel-item">|$)/g)) {
        const a = /<h3>\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(m[1]);
        if (!a) continue;
        const p = /<p>([\s\S]*?)(?:<\/p>|<\/div>)/.exec(m[1])?.[1] ?? '';
        const group = /class="from">来自<a[^>]*>([^<]+)<\/a>/.exec(m[1])?.[1] ?? '';
        const url = String(a[1]).replace(/\?.*$/, '');
        const hit = item(a[2], url, p);
        if (group) hit.from = decodeEntities(group);
        out.push(hit);
    }
    return out;
}

/** 贴吧热议话题。 */
export function parseTieba(text) {
    const list = parseJson(text)?.data?.bang_topic?.topic_list;
    return (Array.isArray(list) ? list : []).map(t => item(t?.topic_name, t?.topic_url, t?.topic_desc || t?.abstract));
}

/** 虎扑（步行街热帖）。 */
export function parseHupu(text) {
    const list = parseJson(text)?.data?.topicThreads;
    return (Array.isArray(list) ? list : []).map(t => item(t?.title, t?.url || (t?.tid ? `https://bbs.hupu.com/${t.tid}.html` : ''), t?.replies ? `${t.replies} 条回复` : ''));
}

/** DailyHotApi 的统一格式：{ data:[{ title, desc, url }] }（咩咩以后自建时用）。 */
export function parseDailyHot(text) {
    const list = parseJson(text)?.data;
    return (Array.isArray(list) ? list : []).map(t => item(t?.title, t?.url || t?.mobileUrl, t?.desc));
}

export const FEED_FORMATS = { rss: parseRss, dailyhot: parseDailyHot };

export const FEED_SOURCES = [
    { id: 'zhihu', label: '知乎热榜', url: 'https://api.zhihu.com/topstory/hot-lists/total?limit=30', parse: parseZhihu },
    { id: 'douban', label: '豆瓣小组', url: 'https://www.douban.com/group/explore', parse: parseDoubanGroup },
    { id: 'tieba', label: '贴吧热议', url: 'https://tieba.baidu.com/hottopic/browse/topicList', parse: parseTieba },
    { id: 'hupu', label: '虎扑', url: 'https://m.hupu.com/api/v2/bbs/topicThreads?topicId=1&page=1', parse: parseHupu },
    { id: 'sspai', label: '少数派', url: 'https://sspai.com/feed', parse: parseRss },
    { id: 'gcores', label: '机核', url: 'https://www.gcores.com/rss', parse: parseRss },
];

// 时政、灾难、刑案默认不进池：角色是来闲聊的，不是来播新闻的（热榜头部这类很多，实测微博 / 知乎都有）
const SENSITIVE = /习近平|总书记|国家主席|总理|外交部|国务院|中共|党中央|共产党|人大|政协|台湾|台独|两岸|元首|会晤|领导人|美方|中方|特朗普|普京|俄乌|乌克兰|以色列|巴勒斯坦|加沙|战争|军演|导弹|核武|选举|总统|制裁|关税|遇难|身亡|死亡|离世|去世|逝世|坠楼|自杀|命案|杀害|凶手|强奸|性侵|恐袭|爆炸|地震|空难/;
export const isSensitive = hit => SENSITIVE.test(`${hit?.title ?? ''} ${hit?.summary ?? ''}`);

/** 解析 + 清洗：只留有标题、有安全 https 链接、非首页、非敏感的条目，标题摘要限长。 */
export function cleanItems(raw, max = 30) {
    const out = [];
    const seen = new Set();
    for (const h of raw ?? []) {
        if (!h?.title || !h.url || seen.has(h.url)) continue;
        try { const u = new URL(h.url); if (u.protocol !== 'https:' || (u.pathname.length <= 1 && !u.search)) continue; } catch { continue; }
        if (isSensitive(h)) continue;
        seen.add(h.url);
        out.push({ title: h.title.slice(0, 60), url: h.url, summary: (h.summary ?? '').slice(0, 80), ...(h.from ? { from: h.from.slice(0, 20) } : {}) });
        if (out.length >= max) break;
    }
    return out;
}
