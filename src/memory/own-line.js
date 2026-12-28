// TA 给自己改的小东西（状态、拍一拍）：一行一个，不进气泡。这里认各种写法，内容怎么存见 core/own/。
const WORDS = { 状态: 'mood', 狀態: 'mood', 拍一拍: 'pat' };
export const OWN_WORDS = { 改状态: 'mood', 改拍一拍: 'pat' };
const WORD_OF = Object.fromEntries(Object.entries(OWN_WORDS).map(([word, key]) => [key, word]));
export const OWN_LIMIT = { mood: 24, pat: 20 }; // 拍一拍是每个后缀的字数
export const PAT_MAX = 3;

const NAME = Object.keys(WORDS).join('|');
const OPEN = '[\\[［【（(]', CLOSE = '[\\]］】）)]';
// 行首可以有列表号、引用号和加粗；「把状态改成：」也算。前面写了自己名字的，由 speaker 认。
const lead = /^(?:\s*(?:[-+*•·>]\s+|\d+[.)、]\s*))*[\s*_\x60]*/;
const head = new RegExp(`^${OPEN}?\\s*(?:改\\s*(${NAME})|[把将](${NAME})改)(?:[为為]|成)?\\s*`);
// 夹在一句话末尾的「[改状态：…]」拆成单独一行；没有括号的不拆，免得切坏平常的话。
const tail = new RegExp(`^(.*\\S)\\s*(${OPEN}\\s*改\\s*(?:${NAME})\\s*[:：][^\\[\\]［］【】（）()]*${CLOSE})\\s*$`);
const self = new Set(['我', '自己', 'TA', 'ta', '本人', '{{char}}']);
const quotes = /^[「『“"'‘]+|[」』”"'’]+$/g;

/** 拍一拍存成一行，几个后缀用｜隔开；以前只写一个的照样认。 */
export const patList = text => String(text ?? '').split(/[｜|]/).map(part => part.trim()).filter(Boolean);

/** 清洗成一小句：换行、竖线、尖括号、花括号都去掉，照抄来的格式说明也去掉。拍一拍留下隔开后缀的竖线。 */
export function cleanOwn(key, value) {
    if (key !== 'pat') return cleanLine(key, value);
    const parts = patList(dropNotes(value)).map(part => cleanLine(key, part)).filter(Boolean);
    const real = parts.length > 1 ? parts.filter(part => !NONE.test(part) && !SAME.test(part)) : parts;
    return [...new Set(real)].slice(0, PAT_MAX).join('｜');
}
const dropNotes = value => String(value ?? '').replace(/[（(][^（()）]*(?:字内|字以内|省略|不改|清掉|名字下面|后面|单独一行|随机出一个)[^（()）]*[)）]?/g, '');
function cleanLine(key, value) {
    const text = dropNotes(value).replace(/[｜|<>＜＞{}\s]+/g, ' ').trim().replace(quotes, '').trim();
    return Array.from(text).slice(0, OWN_LIMIT[key]).join('').trim();
}
const NONE = /^(?:无|没有|暂无|空|清空|清掉|清除|取消|none)[。.]?$/i;
const SAME = /^(?:不变|不改|同上|照旧|保持不变|略|省略|[-—–…./／]+)[。.]?$/;

/** 模型写的内容 → 要存的字；'' 是清掉，null 是当没写。 */
export function ownValue(key, body) {
    const raw = String(body ?? '').trim();
    const text = cleanOwn(key, raw);
    if (!text || SAME.test(text)) return null;
    return NONE.test(text) ? '' : text;
}

/** 一行是不是改状态、改拍一拍：不是给 null；是就给 { key, word, who, body }，who 是写在关键词后面的名字。 */
export function ownLine(source, speaker = '') {
    let line = String(source ?? '').replace(lead, '');
    if (speaker && line.startsWith(speaker)) line = line.slice(speaker.length).replace(/^[\s*_]*(?:[:：]\s*)?/, '');
    const match = head.exec(line);
    if (!match) return null;
    const key = WORDS[match[1] ?? match[2]], word = WORD_OF[key];
    let rest = line.slice(match[0].length);
    const spaced = /\s$/.test(match[0]), boxed = new RegExp('^' + OPEN).test(line);
    // 整行套着括号的去掉收尾，只框住关键词的去掉那半个
    if (boxed) rest = rest.replace(new RegExp(`^\\s*${CLOSE}`), '：').replace(new RegExp(`${CLOSE}[\\s*_\\x60]*$`), '');
    rest = rest.replace(/^[*_\x60]+/, '').replace(/[*_\x60\s]+$/, '');
    if (match[2] && !/^[:：「『“"]/.test(rest)) return null; // 「把状态改成忙」是平常说话
    const colon = /^([^:：｜|=＝「『“"]{0,24})[:：｜|=＝][*_\x60\s]*[:：]?\s*(.*)$/.exec(rest);
    // 没写冒号、直接列了几个后缀的，竖线前面不是名字
    if (colon && key === 'pat' && colon[1].trim() && /^[｜|]/.test(rest.slice(colon[1].length))) return { key, word, who: '', body: rest };
    if (colon) {
        const who = colon[1].replace(/^[\s@（(]+|[\s）)*_]+$/g, '');
        return who && !spaced && !/^[\s@（(]/.test(colon[1]) ? null : { key, word, who: who === speaker || self.has(who) ? '' : who, body: colon[2] };
    }
    if (!rest || spaced || /^[「『“"]/.test(rest)) return { key, word, who: '', body: rest };
    return null; // 「改状态了吗」「改状态吧」
}

export const splitOwn = line => { const match = tail.exec(line); return match ? [match[1], match[2]] : [line]; };
