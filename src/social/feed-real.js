// 手动刷新时混进微博的真热点：取候选、读模型挑的编号、拼回帖子。
// 模型只交编号和转发语；标题、来源、链接一律由代码按编号从真实条目里填。
import { cleanLine } from '../media/link-card.js';

export const REAL_MODES = ['auto', 'always', 'never'];
const WAIT_MS = 3000;
const OFFER = 8;
const FETCH = 20; // 多取几条，去掉微博里出现过的还够挑
const OPEN_CAP = [2, 4]; // 新帖不限时，真帖跟编的微博条数走，夹在这个范围里

/** 这次给模型看的候选。关了、上限放不下、没同意联网、抓取失败或超过三秒，都是空的。 */
export async function realCandidates({ search, timers, settings, posts = [], text, persona }) {
    if (settings.realNews === 'never' || (settings.maxPosts != null && settings.maxPosts < 2)) return [];
    let timer;
    const late = new Promise(done => { timer = timers.setTimeout(() => done([]), WAIT_MS); });
    const items = await Promise.race([Promise.resolve(search?.headlines(FETCH, { text, persona })).catch(() => []), late]);
    timers.clearTimeout(timer);
    const used = new Set(posts.flatMap(p => [p.real?.url, p.original?.real?.url]));
    return (items ?? []).filter(item => !used.has(item.url)).slice(0, OFFER).map((item, i) => ({
        ref: `F${i + 1}`, url: item.url, source: item.source,
        sourceLabel: cleanLine(item.sourceLabel, 20), title: cleanLine(item.title, 80), summary: cleanLine(item.summary, 80),
    }));
}

export const realLines = items => items.map(x => [x.ref, x.sourceLabel, x.title, x.summary].filter(Boolean).join('｜')).join('\n');

/** 从回信里摘出「热点 / 热评」行。rest 是剩下的部分，照常按动态解析。 */
export function splitReal(raw) {
    const rest = [], picks = [], replies = [];
    let unfit = false;
    for (const row of String(raw ?? '').split('\n')) {
        const [, open, key, tail] = /^\s*(?:[-*•]\s*)?([[【])?\s*(热点|热评)(?![一-龥])\s*[:：]?\s*(.*?)\s*$/.exec(row) ?? [];
        if (!key) { rest.push(row); continue; }
        if (/^[】\]]?\s*[:：]?\s*不合适/.test(tail)) { unfit = true; continue; }
        const body = open ? tail.replace(/[】\]]$/, '') : tail;
        const [, ref, name, text] = /^(F\d+)\s*@([^@:：\]】]{1,40})[\]】]?\s*[:：]?\s*(.*)$/i.exec(body) ?? [];
        if (ref && text) (key === '热点' ? picks : replies).push({ ref: ref.toUpperCase(), name: name.trim(), text: text.trim() });
    }
    return { rest: rest.join('\n'), picks, replies, unfit };
}

/**
 * 真帖和编帖拼成一批。编号对不上的丢掉；一条没挑中就用来源名补一两条；
 * 「看情况」时模型写了不合适就一条不放。真帖算在新帖上限里，超出的编帖从微博开始删。
 */
export function mixReal(lines, found, items, { maxPosts, mode, userName, netName }) {
    if (!items.length || (mode === 'auto' && found.unfit)) return lines;
    const written = lines.filter(x => x.type === 'post' && x.app === 'weibo').length;
    const cap = maxPosts == null ? Math.min(OPEN_CAP[1], Math.max(OPEN_CAP[0], written)) : Math.floor(maxPosts / 2);
    if (cap < 1) return lines;
    const post = (item, name, text, replies = []) => ({ type: 'post', app: 'weibo', name, text, replies,
        real: { title: item.title, url: item.url, source: item.source, sourceLabel: item.sourceLabel } });
    const left = new Map(items.map(item => [item.ref, item]));
    const real = [];
    for (const pick of found.picks) {
        const item = left.get(pick.ref);
        if (real.length >= cap || !item || ['用户', '我', 'me', userName, netName].includes(pick.name)) continue;
        left.delete(pick.ref);
        real.push(post(item, pick.name, pick.text, found.replies.filter(r => r.ref === pick.ref)));
    }
    if (!real.length) real.push(...items.slice(0, Math.min(2, cap)).map(item => post(item, item.sourceLabel, item.title)));
    const fake = [...lines];
    if (maxPosts != null) {
        let extra = fake.filter(x => x.type === 'post').length - (maxPosts - real.length);
        for (const app of ['weibo', 'moments']) {
            for (let i = fake.length - 1; i >= 0 && extra > 0; i--) {
                if (fake[i].type === 'post' && fake[i].app === app) { fake.splice(i, 1); extra--; }
            }
        }
    }
    // 穿插着放，别让真帖扎成一堆
    let at = 0;
    for (const item of real) {
        while (at < fake.length && fake[at].type !== 'post') at++;
        at = Math.min(fake.length, at + 1);
        fake.splice(at, 0, item);
        at++;
    }
    return fake;
}
