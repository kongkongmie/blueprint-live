// TA 又冒出一条和近聊里一模一样的长句：多半是模型照抄了记录，去掉这一条。短句、语气词、口头禅不管。
const MIN = 16; // 汉字一个算一，外文一个词算二
const NEAR = 200;
// 这几种未必会变成一条消息，只剩它们也算「一条不剩」。
const LOOSE = new Set(['forward', 'receipt', 'avatarChoice', 'retract']);
// 用户这轮想听 TA 再说一遍；认宽一点，宁可留着重复也不误删。
const AGAIN = /再(?:说|讲|发|念|来|打|写|读|背|给)|再[^。！？\n]{0,6}一[次遍]|重复|复述|重[说发讲]|[两几]遍|一遍|原话|原文|(?:刚[才刚]|之前|上次|昨[天晚])[^。！？\n]{0,8}(?:说|讲|发|那[句条段])|(?:念|背|抄|读)(?:给|出来|一下)|复制|转述|没(?:看|听|收)[到清见懂]|说(?:了|的|过)?(?:什么|啥)|\b(?:again|repeat|say that)\b/i;
// 早就约好每天都要说的那种。
const RITUAL = /(?:每[天晚早次]|以后|睡前)[^。！？\n]{0,12}(?:[跟对给]我|都[要得])[^。！？\n]{0,6}[说念讲发]/;

const key = text => String(text ?? '').normalize('NFKC').replace(/[\s\p{P}\p{S}]+/gu, ' ').trim().toLowerCase();
const weight = plain => plain.split(' ').reduce((sum, word) => sum + (word.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/gu)?.length ?? 0)
    + 2 * (word.match(/[^\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]+/gu)?.length ?? 0), 0);
const compact = plain => plain.replaceAll(' ', '');

/**
 * bubbles 是刚解析好的回复；history 是这个会话的近聊（可以带上本轮用户的话）；askedIds 是本轮用户发的那几条。
 * 群里按说话人各比各的；去掉后没有像样的一条剩下，就原样还回去。
 */
export function dropEchoes(bubbles, history, askedIds = []) {
    const near = history.slice(-NEAR), ids = new Set(askedIds);
        const asked = near.filter(m => ids.has(m.id));
    if (asked.some(m => AGAIN.test(m.text ?? '')) || near.some(m => m.from === 'me' && RITUAL.test(m.text ?? ''))) return bubbles;
    const wanted = new Set(asked.map(m => m.quoteId).filter(Boolean));
    const said = near.filter(m => m.from !== 'me' && m.kind === 'text' && !m.byUser && !wanted.has(m.id))
        .map(m => ({ from: m.from, text: key(m.text) })).filter(row => weight(row.text) >= MIN);
    if (!said.length) return bubbles;
    const echo = ({ kind, text, from }) => {
        if (kind !== 'text') return false;
        const same = compact(key(text));
        return said.some(row => (!from || row.from === from) && compact(row.text) === same);
    };
    const kept = bubbles.filter(bubble => !echo(bubble));
    if (kept.length === bubbles.length || !kept.some(bubble => !LOOSE.has(bubble.kind))) return bubbles;
    // 心声默认挂在最后一条上，那条去掉了就挪给剩下的最后一条。
    const voice = bubbles.findLast(bubble => bubble.innerVoice && !kept.includes(bubble))?.innerVoice;
    const at = kept.findLastIndex(bubble => !LOOSE.has(bubble.kind));
    return voice && !kept[at].innerVoice ? kept.map((bubble, i) => i === at ? { ...bubble, innerVoice: voice } : bubble) : kept;
}
