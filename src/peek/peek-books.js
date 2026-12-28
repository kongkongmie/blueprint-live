// 备忘录里的两本：平常那本，和 TA 藏着写<user>的「辱追备忘录」。同一页、同一套编号，藏起来的条目带 secret。
export const SECRET_BOOK = '辱追备忘录';
/** record.seen 里的记号：这趟翻开过藏起来的那本。 */
export const SECRET_SEEN = 'notes:secret';

/** 这个人的手机里有没有藏起来的那本。主脑没有；设置里关掉就没有。 */
export const hasSecret = (settings, contact = null) => settings?.rules?.peekSecret !== false && !contact?.isBrain;
export const bookName = (row, app) => (row.secret ? SECRET_BOOK : app);
/** 关掉以后，在那本里添过的话也不再提。 */
export const shownTraces = (settings, traces) => (hasSecret(settings) ? traces : traces.filter(trace => !trace.secret));
/** 关掉以后，只留平常那本。 */
export const shownRows = (rows, secret) => (secret ? rows : rows.filter(row => !row.secret));
/** 两本各留各的条数，不互相挤。 */
export const keepBooks = (rows, limit) => [false, true].flatMap(secret => rows.filter(row => !!row.secret === secret).slice(0, limit));

const DECOR = '[\\s>#＃*_\\-•·\\[［【「《]*';
const HEAD = new RegExp(`^${DECOR}(?:[^\\s｜|:：，。]{1,20}的)?(?:(辱追(?:备忘录)?)|(?:正常|普通|平常)?的?备忘录)[\\s\\]］】」》*_]*(?:（[^）]*）|\\([^)]*\\))?[\\s:：*_]*$`);
// 行首的「辱追｜」；写成【辱追】、【辱追备忘录】接着写内容的也认。
const MARK = new RegExp(`^${DECOR}(?:\\d+[.)、]\\s*)?辱追(?:备忘录)?(?:[\\s*_]*[｜|:：]|\\s*[\\]］】」》][\\s*_]*[｜|:：]?)\\s*`);
const RULE = /^\s*(?:[-—*_=]{3,}|[#＃]{1,3}\s+\S.*)\s*$/;
const ACTION = /^\s*(?:[-*•·]\s*)?(?:续写|划掉)\s*\d/;

/**
 * 把一次写回来的两本分开，返回 [{ secret, text }]。标题和行首的「辱追｜」有一个就分得清，顺序反了也行。
 * 两样都漏写时，全文正好隔成两段（分隔线、别的标题，或一个空行），后一段算藏起来的那本。
 */
export function splitBooks(text) {
    const groups = [];
    let secret = false, gap = 'start', marked = false;
    const put = (line, own) => {
        const last = groups.at(-1);
        if (!last || gap || last.secret !== own) groups.push({ secret: own, gap, lines: [line] });
        else last.lines.push(line);
        gap = '';
    };
    for (const line of String(text ?? '').split(/\r?\n/)) {
        const head = HEAD.exec(line);
        if (head) { secret = !!head[1]; marked ||= secret; gap ||= 'head'; continue; }
        if (!line.trim()) { gap ||= 'blank'; continue; }
        if (RULE.test(line)) { gap = 'rule'; continue; }
        const mark = MARK.exec(line);
        if (mark) marked = true;
        const body = mark ? line.slice(mark[0].length) : line;
        if (body.trim()) put(body, secret || !!mark);
    }
    if (!marked) {
        for (const kinds of [['rule'], ['rule', 'blank']]) {
            const starts = groups.map((group, i) => (i && kinds.includes(group.gap) ? i : -1)).filter(i => i > 0);
            if (starts.length !== 1) continue;
            const tail = groups.slice(starts[0]);
            if (tail.some(group => group.lines.some(line => !ACTION.test(line)))) for (const group of tail) group.secret = true;
            break;
        }
    }
    return groups.map(group => ({ secret: group.secret, text: group.lines.join('\n') }));
}
