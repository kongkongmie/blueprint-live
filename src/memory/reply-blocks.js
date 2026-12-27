// 回复里的【标题】：每块内容前面单独一行，如【沈既白的私聊】【透视】【动态】。
// 漏写标题时照旧按行首的词认；写了标题的，漏掉行首的词也能归对地方。

// 一次只写一件事的任务，标题只给模型看，读的时候直接去掉。这些名字不能和行首关键词重名。
const TASK = '广场短评|早晨一页|每日一读|心声卡片|对戏|长文|打电话|陪伴回话|陪伴|回信|出门一趟|交换日记|作息|聊天小结|群聊小结|好友计划|申请答复|断开联系|剧情总结|核对关系|整理设定|手机内容|剧情天气|写画面|整理长相';
const CHAT = '私聊|群聊|透视|心声|小本本|动态|寄信|晚点想起';
// 前面多了列表号、引用号，加粗写在括号里，或写到一半断掉（只剩左括号），都还算标题。
const pattern = names => new RegExp(`^[ \\t]*(?:(?:[-+*•·>]|\\d+[.)、])[ \\t]*)?(?:[#＃]{1,3}[ \\t]*)?(?:\\*\\*)?[\\[［【]+[ \\t]*(?:\\*\\*)?(?:[^\\]］】\\n]{1,60}的[ \\t]*)?(${names})[ \\t]*(?:\\*\\*)?(?:[\\]］】]+(?:\\*\\*)?[ \\t]*[:：]?[ \\t]*|[ \\t]*$)`, 'gm');
const TASK_HEAD = pattern(TASK), CHAT_HEAD = new RegExp(pattern(CHAT).source);

const ANY_HEAD = new RegExp(pattern(`${CHAT}|${TASK}`).source);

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

const KEYED = /^\s*(?:[-+*•·]\s+)?(?:\*\*)?[\[［【]?\s*(?:换头像|心声|小本本|消息|朋友圈|微博|评论|回复|点赞|开小号|改名|关系变化|小结|纪事)/;
const FEED = /^\s*(?:朋友圈|微博|评论|回复|点赞|开小号|改名)(?=\s*[:：]|\s)/;
const FEED_LINE = /^\s*\S+\s+(?:p\d+\s+)?(?:c\d+\s+)?@/;
const BLANK = /^(?:[（(]\s*可选\s*[）)]|[（(]?\s*(?:无|没有|暂无|省略)[^｜|]{0,12})$/;

/** 按标题分块，换成行首关键词的老写法，后面的解析不用知道有没有标题。没写标题的原样返回。 */
export function unfoldBlocks(text) {
    let block = '', found = false;
    const lines = String(text ?? '').split(/\r?\n/).flatMap(source => {
        let line = source;
        const head = CHAT_HEAD.exec(line);
        if (head) {
            found = true;
            line = line.slice(head[0].length).replace(/[\[［【]\s*[/／\\][^\]］】]*[\]］】]\s*$/, '');
            // 「[透视] 独白」写在同一行的只管这一句，后面接着算原来那块。
            if (['透视', '心声'].includes(head[1]) && line.trim()) return [KEYED.test(line) ? line : '心声：' + line.trim()];
            block = head[1];
            if (block === '寄信') return line.trim() ? ['## 寄信', line] : ['## 寄信'];
        }
        if (!line.trim()) return [];
        switch (block) {
            case '私聊': return [FEED.test(line) && !FEED_LINE.test(line) ? '消息：' + line.trim() : line];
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
