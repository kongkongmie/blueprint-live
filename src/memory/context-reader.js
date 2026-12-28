import { isStoryGuide } from '../core/guide-retract.js';
// 正文只读适配器：从酒馆 chat 现读 <meow_FM>，不存任何副本。
import { settleStoryTime } from '../realtime/story-time.js';
import { normalizeStoryHistory } from '../storage/basics.js';
import { isGreetingRow } from '../storage/floor-replay.js';
import { MEOW_FM_KEYS, patchFloorPhone, readFloorPhoneSummary } from './floor-phone.js';

// 格式：<meow_FM> 内每行「键：值」（全角或半角冒号），键 serial/time/scene/plot/anchor/echo...

const THINK = /<(think|thinking|Preprint|ECoT)\b[^>]*>[\s\S]*?<\/\1>/gi;
const STATUS = /<(meow_FM|status|status_bar|statusbar|状态栏)(?:\s[^>]*)?>[\s\S]*?(?:<\/\1\s*>|$)/gi;
// 只认显式大总结标记，隐藏楼层本身不代表总结（通常只是被收录的原文）。
const SUMMARY_BLOCK = /<(meow_large_summary|mewo_large_summary|large_summary|大总结)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi;
const SUMMARY_HEADER = /^(?:#{1,6}\s*)?(?:[【\[])?(?:喵喵)?(?:大总结|meow[-_ ]large[-_ ]summary|mewo[-_ ]large[-_ ]summary)(?:[】\]])?(?:[：:]\s*|[ \t]*(?:\r?\n|$))/i;
const SUMMARY_KEYS = ['meowLargeSummary', 'mewoLargeSummary', 'meow-large-summary', 'mewo-large-summary', 'meow_large_summary', 'mewo_large_summary', 'largeSummary', '大总结'];
// 喵喵大总结 2.x 把总结存在聊天元数据里，被它收走的楼会隐藏。
const MEOW_STORE = 'auto_large_summary';
function meowMemory(metadata) {
    const store = metadata?.[MEOW_STORE], backup = store?.memoryBackup;
    if (!backup || backup.archiveId !== store.archiveId || store.memoryLost || store.branch?.pending || store.pendingContinuation) return '';
    return typeof backup.content === 'string' ? backup.content : '';
}
const FIELDS = new RegExp(`^[ \\t]*(${MEOW_FM_KEYS.join('|')})[ \\t]*[:：]`, 'gim');

export function parseMeowFM(text) {
    if (typeof text !== 'string') return null;
    const phone = readFloorPhoneSummary(text);
    let block = phone?.fields;
    if (block == null) {
        const clean = text.replace(THINK, '');
        const blocks = [...clean.matchAll(/<meow_FM\s*>([\s\S]*?)<\/meow_FM\s*>/gi)];
        block = blocks.at(-1)?.[1];
        if (block == null) return null;
    }
    const fields = [...block.matchAll(FIELDS)];
    if (!fields.length) return null;
    const out = {};
    fields.forEach((f, i) => { out[f[1].toLowerCase()] = block.slice(f.index + f[0].length, fields[i + 1]?.index).trim(); });
    if (phone) out.phone = phone.value;
    return out;
}

/** 轻量文本哈希（djb2，前 N 字），用来做楼层指纹防重 roll / 删楼串记忆。 */
export function hashText(text, n = 60) {
    let h = 5381;
    for (const ch of String(text ?? '').slice(0, n)) h = ((h << 5) + h + ch.codePointAt(0)) | 0;
    return (h >>> 0).toString(36);
}

function hashFloorText(text) {
    return hashText(typeof text === 'string' && /\bphone[ \t]*[:：]/i.test(text) ? patchFloorPhone(text, null).mes : text);
}

export function floorAnchor(chat, index) {
    const m = chat?.[index];
    if (!m) return null;
    return { floor: index, sendDate: String(m.send_date ?? ''), swipeId: Number(m.swipe_id ?? 0), msgHash: hashFloorText(m.mes) };
}

/**
 * 在当前 chat 里找一个楼层锚（回溯失效守卫用）。
 * ok：楼层还在（删了前面的楼会让它整体上移，按 send_date + swipe + 哈希重新定位，返回新楼号）；
 * swapped：同一位置还是那一楼，但内容换了（切到别的候选 / 被改写，原候选还留在 swipes 里）；
 * gone：楼被删了，或者内容被重生成覆盖、找不到原文。没有锚（null）一律当 ok（未受守卫）。
 */
export function locateAnchor(chat, anchor) {
    if (!anchor) return { state: 'ok', floor: null };
    const list = chat ?? [];
    const same = m => m && !m.is_user && !m.is_system && String(m.send_date ?? '') === anchor.sendDate && Number(m.swipe_id ?? 0) === anchor.swipeId && hashFloorText(m.mes) === anchor.msgHash;
    if (same(list[anchor.floor])) return { state: 'ok', floor: anchor.floor };
    const moved = list.findIndex(same);
    if (moved >= 0) return { state: 'ok', floor: moved };
    const at = list[anchor.floor];
    if (at && !at.is_user && !at.is_system && Array.isArray(at.swipes) && at.swipes.some(s => hashFloorText(s) === anchor.msgHash)) return { state: 'swapped', floor: anchor.floor };
    return { state: 'gone', floor: null };
}

// 正文以外的东西：剧情分支、小剧场、成就表这类附加块，和折叠起来的面板。酒馆正则一般已经清过，这里兜底。
const EXTRA_BLOCK = /<(details|branches|snow|top_blueprint|forum|jianshouji|beiwanglu|disco|meow_AM|UpdateVariable|StatusBlock|StatusPlaceHolderImpl|成就表|时间线|网文元素|里世界|小剧场|选项)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi;
const asIs = text => String(text ?? '');

/** 有正文标签就只取里面，没有就去掉附加块。 */
function bodyOnly(text) {
    const parts = [...text.matchAll(/<content(?:\s[^>]*)?>([\s\S]*?)<\/content\s*>/gi)].map(m => m[1]);
    return (parts.length ? parts.join('\n') : text).replace(EXTRA_BLOCK, '');
}
const stripTags = text => text
    .replace(/```[^\n]*\n([\s\S]*?)```/g, (all, code) => (/<\/?[a-z][^>]*>/i.test(code) ? '' : all)) // 前端卡片的代码
    .replace(/<!--[\s\S]*?-->|<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, '');

/** 摘要各栏也过一遍正则、去标签。 */
function cleanFields(fm, clean) {
    return Object.fromEntries(Object.entries(fm).map(([key, value]) =>
        [key, typeof value === 'string' && value ? stripTags(cleanStoryText(clean(value))).trim() : value]));
}

function cleanStoryText(raw) {
    return String(raw ?? '').replace(THINK, '')
        .replace(/<(think|thinking|Preprint|ECoT)\b[^>]*>[\s\S]*$/i, '')
        .replace(STATUS, '').trim();
}

// 楼数按 TA 的回复算，之后你说的话一并带上。字数从最近往前分，放不下就留结尾那段。
export function limitStoryHistory(rows, { historyFloors, maxHistoryChars }) {
    let left = maxHistoryChars;
    const kept = [];
    let replies = 0;
    for (let i = rows.length - 1; i >= 0 && replies < historyFloors && left > 0; i--) {
        const row = rows[i];
        if (!row?.text) continue;
        const text = row.text.length > left ? `…${row.text.slice(1 - left)}` : row.text;
        kept.push({ ...row, text });
        left -= text.length;
        if (!row.isUser) replies++;
    }
    return kept.reverse();
}

export function readStorySummaries(chat, metadata, chatId, maxChars, clean = asIs) {
    const summaries = new Set();
    // 元数据只读明确命名的键。支持纯文本及浅层对象的 summary/text/content，不遍历插件全局缓存。
    const add = value => {
        if (value && typeof value === 'object' && value.chatId != null && String(value.chatId) !== String(chatId)) return;
        const raw = typeof value === 'string' ? value : value?.summary ?? value?.text ?? value?.content;
        if (typeof raw !== 'string') return;
        const text = stripTags(cleanStoryText(clean(raw))).trim().replace(SUMMARY_HEADER, '').trim();
        if (text) summaries.add(text);
    };
    for (const row of chat ?? []) {
        if (!row || row.is_user || (row.chatId != null && String(row.chatId) !== String(chatId))) continue;
        const text = cleanStoryText(row.mes);
        for (const block of text.matchAll(SUMMARY_BLOCK)) add(block[0]);
        if (SUMMARY_HEADER.test(text)) add(text);
        for (const key of SUMMARY_KEYS) add(row.extra?.[key]);
    }
    if (metadata?.chatId == null || String(metadata.chatId) === String(chatId)) {
        for (const key of SUMMARY_KEYS) add(metadata?.[key]);
        add(meowMemory(metadata));
    }
    return [...summaries].join('\n\n').slice(-maxChars);
}

/** 一楼的干净正文：先过酒馆的全局正则，再去思考、状态栏、附加块和标签。 */
const readable = (m, clean = asIs) => stripTags(bodyOnly(cleanStoryText(clean(m.mes, !!m.is_user))).replace(SUMMARY_BLOCK, ''))
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** 整段正文，不设上限（破墙用）。有大总结时，被它收走而隐藏的楼层不再重复给；没有就连隐藏楼层一起给。 */
export function readFullStory(chat, { chatId, metadata, clean = asIs } = {}) {
    const rows = (Array.isArray(chat) ? chat : []).filter(m => m && !isStoryGuide(m) && m.extra?.type !== 'narrator' && !isGreetingRow(m));
    const summary = readStorySummaries(rows, metadata, chatId, Infinity, clean);
    const lines = [];
    for (const m of rows) {
        if (m.is_system && (summary || m.extra?.type)) continue;
        if (SUMMARY_KEYS.some(key => m.extra?.[key]) || SUMMARY_HEADER.test(cleanStoryText(m.mes))) continue;
        const text = readable(m, clean);
        if (text) lines.push({ floor: chat.indexOf(m), text: `${m.name || (m.is_user ? '用户' : '角色')}：${text}` });
    }
    return { summary, floors: lines.length, text: lines.map(l => `#${l.floor} ${l.text}`).join('\n\n') };
}

/** 一楼摘要在提示词里的样子，封顶也按它算字数。 */
export const recentLine = fm => [fm.time, fm.plot || fm.scene, fm.anchor && `锚点：${fm.anchor}`].filter(Boolean).join('｜');

const carriesSummary = m => !!m && !m.is_user && (SUMMARY_KEYS.some(key => m.extra?.[key])
    || /大总结|large[-_ ]summary/i.test(m.mes ?? '') && (text => new RegExp(SUMMARY_BLOCK.source, 'i').test(text) || SUMMARY_HEADER.test(text))(cleanStoryText(m.mes)));

/**
 * 还没被大总结收走的楼：总结时会隐藏旧楼的，没隐藏的都算；没隐藏旧楼的，从写着总结的那一楼往后算。
 * 整段都没有大总结，隐藏的楼也算上（要给 chatId 才判断得出有没有）。
 */
function unsummarized(list, metadata, chatId) {
    const at = list.findLastIndex(m => carriesSummary(m) && (m.chatId == null || chatId == null || String(m.chatId) === String(chatId)));
    const stored = (metadata?.chatId == null || String(metadata.chatId) === String(chatId))
        && (SUMMARY_KEYS.some(key => metadata?.[key]) || !!meowMemory(metadata));
    const old = m => m?.is_system && !m.extra?.type;
    if (at < 0 && !stored) return m => !m.is_system || (chatId != null && old(m));
    const folded = at < 0 || list.slice(0, at).some(old);
    return (m, i) => !m.is_system && (folded || i > at);
}

// 正文状态按楼层由新到旧读取，节选按时间正序返回。
// 摘要默认把没被总结的全带上，字数超过 maxHistoryChars 丢最旧的；给了 floors 就只取最近那几条。
export function readStoryContext(chat, { floors, chatId, summaryMetadata, megaTail, clean = asIs, ...options } = {}) {
    const history = normalizeStoryHistory(options);
    const { historyFloors, maxHistoryChars } = history;
    const list = Array.isArray(chat) ? chat : [];
    const fresh = floors == null ? unsummarized(list, summaryMetadata, chatId) : m => !m.is_system;
    const recent = [];
    const chatHistory = [];
    let historyChars = 0, replies = 0, recentChars = 0, full = floors === 0, latest = null;

    for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        if (!m || isStoryGuide(m) || isGreetingRow(m)) continue;
        const wanted = !full && fresh(m, i);
        if (!m.is_user && (wanted || !latest && !m.is_system && floors !== 0)) {
            const fm = parseMeowFM(m.mes);
            const row = fm && { floor: i, anchor: floorAnchor(list, i), fm: cleanFields(fm, clean) };
            if (row && !m.is_system) latest ??= row;
            if (row && wanted) {
                recentChars += recentLine(row.fm).length;
                full = floors == null && recent.length > 0 && recentChars > maxHistoryChars;
                if (!full) recent.push(row);
                if (floors != null && recent.length >= floors) full = true;
            }
        }
        if (m.is_system) continue;
        if (history.enabled && replies < historyFloors && historyChars < maxHistoryChars && m.extra?.type !== 'narrator'
            && !SUMMARY_KEYS.some(key => m.extra?.[key])) {
            const text = SUMMARY_HEADER.test(cleanStoryText(m.mes)) ? '' : readable(m, clean).replace(/\s+/g, ' ');
            if (text) {
                chatHistory.push({
                    floor: i,
                    isUser: !!m.is_user,
                    speaker: String(m.name || (m.is_user ? '用户' : '角色')),
                    text,
                });
                historyChars += text.length;
                if (!m.is_user) replies++;
            }
        }
        if (full && (latest || floors === 0) && (!history.enabled || replies >= historyFloors || historyChars >= maxHistoryChars)) break;
    }
    chatHistory.reverse();
    return {
        latest, recent, chatHistory: limitStoryHistory(chatHistory, history),
        megaTail: megaTail ?? (chatId == null ? '' : readStorySummaries(list, summaryMetadata, chatId, maxHistoryChars, clean)),
        time: settleStoryTime(latest?.fm.time), plot: latest?.fm.plot ?? '', anchor: latest?.fm.anchor ?? '', scene: latest?.fm.scene ?? '',
    };
}
