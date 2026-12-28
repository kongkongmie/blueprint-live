// 把模型的回复按标题分块。标题写错样子、漏写、多打星号、写到一半断掉，都尽量归对地方。
import { stripThinking } from '../line-protocol.js';

/** 标题 → 分区。前面的是标准写法。 */
const TITLES = {
    people: ['联系人', '人物', '主要人物', '新联系人'], world: ['世界观', '世界设定', '世界观设定'], relations: ['关系图', '人物关系图', '人物关系', '关系'],
    cast: ['人物总览', '总览', '人物一览'], groups: ['群聊', '群'], if: ['IF设定', 'IF', '设定变化'], city: ['所在地'], spots: ['剧情地点'],
    prior: ['前情', '前情提要'], relationNow: ['目前关系'], knowsUser: ['已知用户'], narrator: ['仅叙述者'],
};
const KEY_OF = new Map(Object.entries(TITLES).flatMap(([key, names]) => names.map(name => [name.toLowerCase(), key])));
export const SECTION_NAMES = Object.freeze({ people: '联系人', world: '世界观', relations: '关系图', cast: '人物总览', groups: '群聊', if: 'IF设定', places: '所在地', prior: '前情', user: '目前关系' });
const plain = line => line.normalize('NFKC').replace(/[*_`#[\]【】《》]/g, '').replace(/\([^()]*\)|:\s*$/g, '').replace(/\s+/g, '').replace(/^(?:\d+|[一二三四五六七八九十]+)[.、)]/, '').toLowerCase();
const MARKED = /^\s*(?:[-*•]\s+)?(?:[#＃]{1,6}|\*\*|【|［|\[)/;

export const FIELD = /^\s*(?:[-*+•·]\s*)?(?:\*\*|__)?\s*(基础|对用户|经历|简述)\s*(?:\*\*|__)?\s*[:：]\s*(?:\*\*|__)?\s*(.*)$/;
export const cells = line => line.replace(/^\s*(?:[-*+•·]\s+|\d+[.、)]\s*)?/, '').replace(/^\||\|$/g, '').split(/[｜|]/).map(cell => cell.replace(/\*\*|__/g, '').trim());

/** 标题属于哪一块；清洗请求也用它认格式词条里的标题。所在地、剧情地点归 places，后三块归 user。 */
const PART_OF = { city: 'places', spots: 'places', relationNow: 'user', knowsUser: 'user', narrator: 'user' };
export const partOf = key => PART_OF[key] ?? key;
export const sectionOf = line => { const key = KEY_OF.get(plain(line)); return key ? partOf(key) : ''; };

/** 这一行是不是分区标题。没有任何标记的，只认标准写法独占一行。「## 世界观：内容」写在一行的，内容放进 rest。 */
function titleOf(line) {
    const key = KEY_OF.get(plain(line));
    if (key) return MARKED.test(line) || plain(line) === TITLES[key][0].toLowerCase() ? { key, rest: '' } : null;
    const hit = /^\s*(?:[-*•]\s+)?((?:[#＃]{1,2}(?![#＃])|【|［)[^:：]{1,14})[:：]\s*(\S.*)$/.exec(line);
    const inline = hit && KEY_OF.get(plain(hit[1]));
    return inline ? { key: inline, rest: hit[2] } : null;
}

/** 返回 { blocks: Map(分区 → 行), order, cut }。cut 是断在半路的那一块，没断、或正好断在两块之间就是空。 */
export function splitSections(raw, { truncated = false } = {}) {
    let text = stripThinking(raw);
    // 断在半路时最后一行多半只有半句，扔掉。断在下一块的标题上，前一块就是写完的
    const end = text.trimEnd().lastIndexOf('\n'), between = truncated && /^\s*##\s*[^#\s]/.test(text.slice(end + 1));
    if (truncated) text = text.slice(0, Math.max(0, end));
    const blocks = new Map(), order = [], warnings = [];
    let key = '';
    const open = next => { key = next; if (!blocks.has(key)) { blocks.set(key, []); order.push(key); } };
    const lines = text.split(/\r?\n/).filter(line => !/^\s*(?:```|~~~|<\/?live>|\[LOAD:\]\s*$)/i.test(line));
    for (const line of lines) {
        const title = titleOf(line);
        if (title) { open(title.key); if (title.rest) blocks.get(title.key).push(title.rest); continue; }
        if (!line.trim()) { if (key) blocks.get(key).push(''); continue; }
        // 漏了「## 联系人」，直接写起「### 名字」
        if (key !== 'people' && (FIELD.test(line) || /^\s*#{3,}\s*\S/.test(line)) && !blocks.has('people')) {
            const name = key && blocks.get(key).at(-1);
            if (FIELD.test(line) && name && !name.includes('：')) { blocks.get(key).pop(); open('people'); blocks.get('people').push(name); }
            else open('people');
            warnings.push('「联系人」没写标题，按内容认了出来');
        }
        if (!key) open('');
        blocks.get(key).push(line);
    }
    rehome(blocks, order, warnings);
    blocks.delete('');
    const last = order.filter(Boolean).at(-1), cut = !truncated || (between && last) ? '' : last ?? 'people';
    return { blocks, order: order.filter(Boolean), cut, warnings };
}

const GRAPH = /^\s*(?:graph|flowchart)\s|-->|-\.->|==>|[^\s-]\s*---\s*[^\s-]|^\s*[\p{L}\p{N}_]+\s*(?:\[.+\]|\(.+\)|\{.+\})\s*$/iu;
/** 漏了标题的那几行，按写法搬回自己的分区。 */
function rehome(blocks, order, warnings) {
    const move = (from, to, test) => {
        const rows = blocks.get(from);
        if (!rows || blocks.get(to)?.some(line => line.trim())) return;
        const hit = rows.filter(line => line.trim() && test(line));
        if (!hit.length) return;
        blocks.set(from, rows.filter(line => !hit.includes(line)));
        blocks.set(to, hit);
        if (!order.includes(to)) order.splice(order.indexOf(from) + 1, 0, to);
        warnings.push(`「${SECTION_NAMES[to]}」没写标题，按内容认了出来`);
    };
    const entry = line => !FIELD.test(line) && !GRAPH.test(line) && !/^\s*[#＃]/.test(line) && /^\s*(?:[-*]\s*)?[^:：｜|]{1,20}[:：]\s*\S{6,}/.test(line);
    for (const from of ['', 'people', 'world', 'cast', 'groups']) move(from, 'relations', line => GRAPH.test(line));
    move('people', 'world', entry);
}
