import { OWN_WORDS, ownLine, splitOwn } from './own-line.js';
import { dropTaskHeads } from './reply-blocks.js';
export { isBlankNote } from './reply-blocks.js';

const chat = '换头像 消息 表情 语音 图片 位置 链接 转账 红包 通话 未接来电 拍一拍 收款 退还 领取 引用 撤回 转发 约定 心声 分享 小本本+ 小本本-';
export const FEED_KEYWORDS = new Set(['朋友圈', '微博', '评论', '回复', '点赞', '开小号', '改名']);
const domains = {
    chat: [...chat.split(' '), ...Object.keys(OWN_WORDS), ...FEED_KEYWORDS],
    feed: [...FEED_KEYWORDS],
    schedule: ['换头像', '日程', '消息', '补发', '近况', '问候'],
    rewrite: ['换头像', '改写', '作废', '保留'],
    summary: ['小结', '纪事', '关系变化', '小本本+', '小本本-'],
    weather: ['天气'],
    stage: ['摘要'],
    mail: ['去处', '出门', '时候', '画面', '背面', '用上', '带回', '回来说'],
    draw: ['尺寸', '画面', '人物', '长相'],
    peek: ['来由', '壁纸', '备注', '惦记', '草稿', '停在', '通知', '常联系', '专属', '续写', '划掉'],
};
export const PRIVATE_KEYWORDS = new Set(['心声', '小本本+', '小本本-', '仅叙述者', '目前关系', '已知用户', '所在地', '剧情地点']);
export const { chat: CHAT_KEYWORDS, ...TASK_KEYWORDS } = domains;
// 出门、生图和查手机那几个词太日常，只在各自的任务里认，别处照常当普通话。
const LOCAL = ['mail', 'draw', 'peek'];
const all = new Set([...Object.entries(domains).flatMap(([id, words]) => LOCAL.includes(id) ? [] : words), ...PRIVATE_KEYWORDS]);

/** 已经有用处的行首词，不能拿来当应用名认。 */
export const isKeyword = word => all.has(word);

const bare = /^(?:未接来电|拍一拍|收款|退还|领取|通话\s+\d+(?:分(?:\d+秒)?|秒)|点赞\s+p\d+\s+@\S+|(?:作废|保留|划掉)\s+\d+|转发\s+F\d+)$/i;
const wrappers = /^(?:\s*(?:[-+*•·]\s+|\d+[.)、]\s*))*\s*(?:\*\*|__|\x60)?\s*/;
const decorated = line => line.replace(wrappers, '').replace(/(?:\*\*|__|\x60)\s*$/, '').trim();
const bracket = /^[\[［【]\s*([/／\\]?)\s*([^\]］】\s:：]+)\s*[:：]?\s*([^\]］】]*)[\]］】]\s*[:：]?\s*/;
const closing = /[\[［【]\s*[/／\\]\s*[^\]］】]+[\]］】]\s*$/;

/** 弱模型常把行首关键词写成 [图片] ……，当作「图片：……」读；单独的收尾标记给 null。 */
function unbracket(line, known = all) {
    const match = bracket.exec(line);
    if (!match || !known.has(match[2])) return line;
    if (match[1]) return null;
    const body = line.slice(match[0].length).replace(closing, '').trim();
    if (FEED_KEYWORDS.has(match[2]) && !match[3] && /^(?:[pc]\d+\s+)*@/.test(body)) return match[2] + ' ' + body; // [朋友圈] @名字：…
    return [match[2], match[3].trim()].filter(Boolean).join(' ') + (body ? '：' + body : '');
}

export function normalizeEnvelope(raw) {
    return String(raw ?? '').replace(/[＜<]\s*([/／\\]?)\s*(live|preprint|thinking|think)(?:\s+[^＞>\n]*)?\s*[＞>]/gi,
        (_, closing, tag) => '<' + (closing ? '/' : '') + tag.toLowerCase() + '>');
}

/** 小本本的加减号常被写成全角、长横，或中间多个空格；漏了加号但格式对的，当作加。 */
const signed = line => line.replace(/^小本本\s*[+＋]\s*(?=[:：]|$)/, '小本本+').replace(/^小本本\s*[-－—–−]+\s*(?=[:：]|$)/, '小本本-').replace(/^小本本(?=\s*[:：].*[｜|])/, '小本本+');

function action(line, keywords) {
    const source = signed(decorated(line.replace(/^(\s*(?:(?:[-+*]\s+|\d+[.)、]\s*))?)(\*\*|__|\x60)([^:：]+)\2(?=\s*[:：])/, '$1$3')));
    const heading = /^##\s+(.+)$/.exec(source);
    if (heading) return { keyword: '##', args: heading[1], body: '' };
    const start = /^([^\s:：\*_\x60「]+)\s*/.exec(source);
    if (!start || !keywords.has(start[1])) return null;
    const keyword = start[1];
    const rest = source.slice(start[0].length);
    if (keyword === '换头像' && rest && !/^[:：]/.test(rest)) return { keyword, args: '', body: '' };
    if (/^(?:开小号|改名)$/.test(keyword) && !rest.startsWith('@')) return null; // 聊天里照常说的「改名：…」
    const clock = /^(?:日程|消息|补发)$/.test(keyword) && /^\d{1,2}[:：]\d{2}\s*[｜|]/.test(rest);
    if (clock) return { keyword, args: '', body: rest };
    const forward = keyword === '转发' && /^(F\d{1,2})(?!\d)\s*[:：]?\s*(.*)$/i.exec(rest);
    if (forward) return { keyword, args: forward[1], body: forward[2] };
    const colon = /^((?:「[^」]*」|[^:：])*?)[:：]\s*(?:\*\*|__|\x60)?\s*(.*)$/.exec(rest);
    if (colon) {
        const args = colon[1].replace(/(?:\*\*|__|\x60)$/, '').trim();
        if (args && !/^(?:语音|转账|红包|引用|转发|心声|分享|朋友圈|微博|评论|回复|点赞|开小号|改名|改写|作废|保留|续写)$/.test(keyword)) return null;
        return { keyword, args, body: colon[2] };
    }
    if (!rest || bare.test(source) || PRIVATE_KEYWORDS.has(keyword)) {
        return { keyword, args: rest, body: '' };
    }
    return null;
}

export function startsProtocolLine(line) {
    return !!action(line, all) && /[:：]|^\s*##\s/.test(line);
}

export function liveBody(text) {
    if (!text.includes('<live>')) return text.replaceAll('</live>', '');
    let active = false;
    return text.split(/(<\/?live>)/).flatMap(piece => {
        if (piece === '<live>' || piece === '</live>') {
            active = piece === '<live>';
            return [];
        }
        return active ? [piece.trim()] : piece.split(/\r?\n/).filter(startsProtocolLine);
    }).join('\n');
}

function sourceLine(raw, speaker) {
    const line = raw.trim().replace(/^\[LOAD:\]\s*/i, '');
    const colon = /^([^:：]+)[:：]\s*(.*)$/.exec(line);
    return speaker && colon?.[1].trim() === speaker ? colon[2] : line;
}

/** 每条输出一枚 token。引文与标题由各任务解释。 */
export function tokenize(raw, domain = 'chat', { speaker } = {}) {
    const keywords = new Set([...(domains[domain] ?? []), ...PRIVATE_KEYWORDS]);
    const lines = String(raw ?? '').split(/\r?\n/).flatMap(splitOwn).map(line => sourceLine(line, speaker));
    const tokens = [];
    for (const source of lines) {
        if (!source || /^\x60{3}/.test(source)) continue;
        const own = LOCAL.includes(domain) ? null : ownLine(source, speaker);
        if (own) { tokens.push({ keyword: own.word, args: own.who, body: own.body, own: own.key }); continue; }
        const clean = unbracket(decorated(source), LOCAL.includes(domain) ? keywords : all);
        if (clean === null) continue;
        const line = clean === decorated(source) ? source : clean;
        const token = action(line, keywords);
        const pending = tokens.at(-1);
        if (!token && pending && !pending.body && !line.startsWith('>') && pending.keyword &&
            pending.keyword !== '换头像' && !pending.own && pending.keyword !== '##' && !bare.test([pending.keyword, pending.args].filter(Boolean).join(' '))) {
            pending.body = line;
            continue;
        }
        tokens.push(token ?? { keyword: '', args: '', body: line });
    }
    return tokens;
}

export function sectionBlocks(tokens, { truncated = false } = {}) {
    const blocks = new Map();
    let active;
    const close = () => blocks.set(active.name, [...(blocks.get(active.name) ?? []), ...active.lines]);
    for (const token of tokens) {
        if (token.keyword === '##') {
            if (active) close();
            active = { name: token.args, lines: [] };
        } else if (active && !PRIVATE_KEYWORDS.has(token.keyword)) active.lines.push(token.body);
    }
    if (active && !truncated) close();
    return blocks;
}

const LOAD = /^(?:\s*\[LOAD:\])+/i;

export function stripThinking(raw) {
    let text = normalizeEnvelope(raw).replace(/<(preprint|thinking|think)>[\s\S]*?<\/\1>/g, '');
    const orphan = [...text.matchAll(/<\/(?:preprint|thinking|think)>/g)].at(-1);
    if (orphan) text = text.slice(orphan.index + orphan[0].length);
    const open = /<(preprint|thinking|think)>/.exec(text);
    if (open) {
        const rest = text.slice(open.index + open[0].length).split(/\r?\n/);
        const resume = rest.findIndex(line => /^\s*(?:\[LOAD:\]\s*)?<live>/i.test(line)
            || open[1] === 'preprint' && (/^\s*\[LOAD:\]/i.test(line) || startsProtocolLine(line)));
        text = text.slice(0, open.index) + (resume < 0 ? '' : '\n' + rest.slice(resume).join('\n'));
    }
    return dropTaskHeads(liveBody(text).replace(LOAD, '')).trim();
}

