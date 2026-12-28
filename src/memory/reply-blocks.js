// 回复里的【标题】：每块内容前面单独一行，如【沈既白的私聊】【透视】【动态】。
// 漏写标题时照旧按行首的词认；写了标题的，漏掉行首的词也能归对地方。

// 一次只写一件事的任务，标题只给模型看，读的时候直接去掉。这些名字不能和行首关键词重名。
const TASK = '广场短评|早晨一页|每日一读|心声卡片|对戏|长文|打电话|陪伴回话|陪伴|回信|出门一趟|交换日记|作息|聊天小结|群聊小结|好友计划|申请答复|断开联系|剧情总结|核对关系|手机舞台资料|更新手机资料|手机内容|剧情天气|写画面|整理长相';
const CHAT = '私聊|群聊|透视|心声|小本本|动态|寄信|晚点想起|透視|心聲|動態|晚點想起|羣聊';
const PLAIN = { 透視: '透视', 心聲: '心声', 動態: '动态', 晚點想起: '晚点想起', 羣聊: '群聊' };
// 前面多了列表号、引用号，加粗写在括号里，或写到一半断掉（只剩左括号），都还算标题。
const pattern = names => new RegExp(`^[ \\t]*(?:(?:[-+*•·>]|\\d+[.)、])[ \\t]*)?(?:[#＃]{1,3}[ \\t]*)?(?:\\*\\*)?[\\[［【]+[ \\t]*(?:\\*\\*)?(?:[^\\]］】\\n]{1,60}的[ \\t]*)?(${names})[ \\t]*(?:\\*\\*)?(?:[\\]］】]+(?:\\*\\*)?[ \\t]*[:：]?[ \\t]*|[ \\t]*$)`, 'gm');
const TASK_HEAD = pattern(TASK), CHAT_HEAD = new RegExp(pattern(CHAT).source);

const ANY_HEAD = new RegExp(pattern(`${CHAT}|${TASK}`).source);

// 整行就是一个标题，括号的或井号的。「#私聊」只有一个井号又没空格，算话题，不算标题。
const BOXED = /^\s*(?:(?:[-+*•·]|\d+[.)、])\s*)?(?:[#＃]{1,6}\s*)?(?:\*\*)?\s*[\[［【]+\s*(?:\*\*)?([^\[\]［］【】]+?)(?:\*\*)?\s*[\]］】]*\s*(?:\*\*)?\s*[:：]?\s*$/;
const HASHED = /^\s*(?:[#＃]{2,6}\s*|[#＃]\s+)(?:\*\*)?([^#＃\[\]［］【】]+?)(?:\*\*)?\s*[:：]?\s*$/;
const HASH_HEAD = new RegExp(`^(?:.{1,60}的\\s*)?(${CHAT})$`);
const END = new RegExp(`^(?:[/／\\\\]\\s*(?:.{1,60}的\\s*)?(?:${CHAT})|(?:.{1,60}的\\s*)?(?:${CHAT})\\s*(?:结束|結束)|能[发發]的[东東]西)$`);
const ANY_NAME = new RegExp(`^(?:.{1,60}的\\s*)?(?:${CHAT}|${TASK})$`);

/** 整行是标题时给出里面的字，否则空。「【重要】明天开会」后面还有话，不算。 */
export const wholeTitle = line => (BOXED.exec(line) ?? HASHED.exec(line))?.[1].trim() ?? '';
export const isMarkTitle = title => END.test(title) || ANY_NAME.test(title);

const NAMES = [...CHAT.split('|').flatMap(name => [name, name + '结束']), ...TASK.split('|'), '能发的东西', '通话'];
/** 写到一半断掉的标题（「【透」），只该问最后一行。 */
export function isHalfTitle(line, speaker) {
    const half = /^\s*(?:[#＃]{1,6}\s*)?(?:\*\*)?[\[［【]+\s*(?:\*\*)?([^\[\]［］【】]*)$/.exec(line)?.[1];
    return half != null && [...NAMES, ...(speaker ? NAMES.map(name => speaker + '的' + name) : [])].some(name => name.startsWith(half));
}

/** 把整份原话按【标题】切开给人看，字一个不少；没有标题的开头放在空标题下。 */
export function replySections(text) {
    const parts = [{ title: '', lines: [] }];
    for (const line of String(text ?? '').split(/\r?\n/)) {
        const head = ANY_HEAD.exec(line);
        if (!head) { parts.at(-1).lines.push(line); continue; }
        const rest = line.slice(head[0].length);
        parts.push({ title: head[0].replace(/^[^\[［【]*[\[［【]\s*|\s*[\]］】][^\]］】]*$/g, ''), lines: rest.trim() ? [rest] : [] });
    }
    return parts.map(part => ({ title: part.title, text: part.lines.join('\n').trim() })).filter(part => part.title || part.text);
}

export const dropTaskHeads = text => text.replace(TASK_HEAD, '');

const KEYED = /^\s*(?:[-+*•·]\s+)?(?:\*\*)?[\[［【]?\s*(?:换头像|改\s*(?:状[态態]|拍一拍)|心声|小本本|消息|朋友圈|微博|评论|回复|点赞|开小号|改名|关系变化|小结|纪事)/;
const FEED = /^(?:朋友圈|微博|评论|回复|点赞|开小号|改名)(?=\s*[:：\]］】]|\s)/;
const FEED_LINE = /^[^\s\]］】]+\s*[\]］】]?\s*(?:p\d+\s+)?(?:c\d+\s+)?@/;
const undress = line => line.replace(/^\s*(?:[-+*•·]\s+|\d+[.)、]\s*)?(?:\*\*)?[\[［【]?\s*/, '');
/** 真动态写明是谁：「朋友圈 @名字：…」；只有「评论：…」的是聊天里的话。 */
const isFeed = line => { const core = undress(line); return FEED.test(core) && FEED_LINE.test(core); };
const looksFeed = line => FEED.test(undress(line)) && !isFeed(line);
/** 模型照抄了「没有就省略」这类说明，或直接写「无」：当没写。 */
export const isBlankNote = text => /^(?:无|没有|暂无|省略)[。.]?$|^[（(][^）)]*(?:省略|没有|没变)[^）)]*[）)]$/.test(String(text ?? '').trim());
const NO_FEED = /^[（(]?\s*(?:可选|(?:这轮|本轮|暂时)?\s*(?:无|没有|暂无|不发|没发)(?:新|的|动态|更新|内容|朋友圈|微博)*)\s*[）)。.]*$|^[-—–/／]+$/;
const BLANK = /^(?:[（(]\s*可选\s*[）)]|[（(]?\s*(?:无|没有|暂无|省略)[^｜|]{0,12})$/;

/** 按标题分块，换成行首关键词的老写法，后面的解析不用知道有没有标题。没写标题的原样返回。 */
export function unfoldBlocks(text, { speaker } = {}) {
    let block = '', found = false;
    const lines = String(text ?? '').split(/\r?\n/).flatMap((source, i, all) => {
        let line = source;
        const title = wholeTitle(line);
        if (i === all.length - 1 && !CHAT_HEAD.test(line) && isHalfTitle(line, speaker)) { found = true; return []; }
        if (END.test(title)) { found = true; block = ''; return []; }
        // 信末尾的「【名字】」是落款，留着
        if (title && title === speaker && !['寄信', '信'].includes(block)) { found = true; return []; }
        const hashed = HASHED.test(line) && HASH_HEAD.exec(title);
        const head = hashed ? [line, hashed[1]] : CHAT_HEAD.exec(line);
        if (head) {
            found = true;
            const name = PLAIN[head[1]] ?? head[1];
            line = line.slice(head[0].length).replace(/[\[［【]\s*[/／\\][^\]］】]*[\]］】]\s*$/, '');
            // 「[透视] 独白」写在同一行的只管这一句，后面接着算原来那块。
            if (['透视', '心声'].includes(name) && line.trim()) return [KEYED.test(line) ? line : '心声：' + line.trim()];
            block = name;
            if (block === '动态' && line.trim()) {
                if (isBlankNote(line) || NO_FEED.test(line.trim())) return [];
                if (!isFeed(line)) block = '私聊'; // 话写在了标题后面，连同下面几行照常当聊天
            }
            if (block === '寄信' && hashed) { block = '信'; return ['## 寄信']; }
            if (block === '寄信') return line.trim() ? ['## 寄信', line] : ['## 寄信'];
        }
        if (!line.trim()) return [];
        switch (block) {
            case '私聊': return [looksFeed(line) ? '消息：' + line.trim() : line];
            case '透视': case '心声': return [KEYED.test(line) ? line : '心声：' + line.trim()];
            case '小本本': {
                if (KEYED.test(line) || !/[｜|]/.test(line)) return KEYED.test(line) ? [line] : [];
                // 每行前面的列表号不是内容；只剩加减号的，照加减号算。
                const [, sign, body] = /^\s*(?:([+＋-])\s*[:：]\s*|(?:[-+＋*•·]|\d+[.)、])\s*)?(.*)$/.exec(line);
                return ['小本本' + (sign === '-' ? '-' : '+') + '：' + body.trim()];
            }
            case '动态': return KEYED.test(line) ? [line] : [];
            case '晚点想起': return KEYED.test(line) ? [line] : /^\s*\d{1,2}[:：]\d{2}\s*[｜|]/.test(line) ? ['消息 ' + line.trim()] : [];
            case '寄信': return BLANK.test(line.trim()) ? [] : [line];
            default: return [line];
        }
    });
    return found ? lines.join('\n') : String(text ?? '');
}
