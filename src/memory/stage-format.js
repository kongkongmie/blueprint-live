import { tokenize } from './output-protocol.js';
// 对戏正文 ↔ 结构化段落（纯函数，样稿见 设计存档/20261222_见面页/stage-parse.js）。
//   *时间｜地点*   > 环境   【名字】[n]   （动作）台词   *心声*
// 只认标记不挑剔：半角全角都收，漏写右括号按到行尾算，认不出的行当环境描写，绝不丢字。
// 返回的都是纯文字，界面自行转义，不执行其中的 HTML。
//
// 心声规则：raw 含心声，只存 extra 供手机显示；mes 由 raw 逐行剥掉心声得到，酒馆主 API 读的是它。
// self = 用户写的那一楼：星号里一律算心声（不认场景行），漏写右星号时藏到这一小段结尾，宁可少发不外泄。
import { stripThinking } from './line-protocol.js';

export const STAGE_KEY = 'blueprintLiveStage';

const SCENE = /^[*＊]+([^*＊]*[｜|][^*＊]*)[*＊]*$/;
const NAME = /^【([^】]+)】\s*(?:[\[［]\s*([\d０-９]+)\s*[\]］])?\s*[:：]?\s*/;
const ENV = /^[>＞]\s*/;
const TAGGED = /\[\s*心声\s*\]([\s\S]*?)(?:\[\s*\/\s*心声\s*\]|$)/g;
const TAG = /\[\s*\/?\s*心声\s*\]/g;
const SELF_NAMES = ['你', '我', '用户'];
const plain = value => String(value ?? '').replace(/\s*\r?\n\s*/g, ' ').trim();
const noStar = text => text.replace(/[*＊]/g, '∗');

/** 补上漏写的右星号，存下的原文以后怎么重读都是同一个结果。 */
function close(line) {
    if (!scan(line).open) return line;
    const text = line.replace(/[*＊\s]+$/, '');
    return scan(text).open ? text + '*' : text;
}

/** 跨行的心声并回一行，之后每行都能单独判断。 */
function fold(text, self) {
    const lines = String(text ?? '').replace(TAGGED, (_, body) => ` *${noStar(plain(body.replace(TAG, '')))}* `).split(/\r?\n/).map(line => line.trim());
    const open = line => scan(line).open;
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        let line = lines[i];
        if (open(line) && (self || !SCENE.test(line))) {
            let end = i + 1;
            while (end < lines.length && lines[end] && !ENV.test(lines[end]) && !NAME.test(lines[end]) && !open(lines[end])) end++;
            const closed = open(lines[end] ?? '') && !ENV.test(lines[end]) && !NAME.test(lines[end]);
            if (closed || self) {
                const last = closed ? end : end - 1;
                line = lines.slice(i, last + 1).join(' ');
                i = last;
            }
        }
        if (line) out.push(self || !SCENE.test(line) ? close(line) : line);
    }
    return out.filter(Boolean);
}

/** 一行里的动作、台词、心声。夹在动作括号里的心声单独拎出来，动作照样完整。 */
function scan(line) {
    const out = [];
    const put = (kind, text) => { if (text.trim()) out.push({ kind, text: text.trim() }); };
    let say = '', act = '', depth = 0, bare = '', held = [], open = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '*' || c === '＊') {
            // 连写的星号算一个标记；收尾只吃同样多个，紧挨着的下一句心声不会漏出来。
            const from = i;
            while (/[*＊]/.test(line[i + 1] ?? '')) i++;
            const width = i - from + 1;
            const rest = line.slice(i + 1);
            const end = rest.search(/[*＊]/);
            const think = end < 0 ? rest : rest.slice(0, end);
            i += think.length;
            open = end < 0;
            for (let n = 0; n < width && /[*＊]/.test(line[i + 1] ?? ''); n++) i++;
            if (depth) held.push(think);
            else { put('say', say); say = ''; put('think', think); }
            continue;
        }
        bare += c;
        if (c === '（' || c === '(') {
            if (!depth++) { put('say', say); say = ''; continue; }
        } else if ((c === '）' || c === ')') && depth && !--depth) {
            put('act', act); act = '';
            held.forEach(text => put('think', text)); held = [];
            continue;
        }
        if (depth) act += c; else say += c;
    }
    put('act', act);
    held.forEach(text => put('think', text));
    put('say', say);
    return { beats: out, bare: bare.trim(), open };
}

function classify(line, { self, names = [] }) {
    if (!self) {
        const scene = SCENE.exec(line);
        if (scene) {
            const [time, ...place] = scene[1].split(/[｜|]/);
            return { type: 'scene', time: time.trim(), place: place.join('｜').trim(), bare: line };
        }
    }
    if (ENV.test(line)) {
        const body = line.replace(ENV, '');
        // 整行加星号的环境描写只是斜体，旁白不算谁的心声。
        const italic = !self && /^[*＊]+([^*＊]+)[*＊]+$/.exec(body);
        const { beats, bare } = italic ? { beats: [], bare: italic[1].trim() } : scan(body);
        return { type: 'env', text: bare, thinks: beats.filter(b => b.kind === 'think'), bare: bare && '> ' + bare };
    }
    const name = NAME.exec(line);
    if (name && (!self || SELF_NAMES.includes(name[1].trim()) || names.includes(name[1].trim()))) {
        const { beats, bare } = scan(line.slice(name[0].length));
        const head = `【${name[1].trim()}】${name[2] ? `[${name[2].normalize('NFKC')}]` : ''}`;
        return { type: 'turn', name: name[1].trim(), no: name[2]?.normalize('NFKC') ?? '', beats, bare: self ? bare : head + bare };
    }
    return { type: 'line', ...scan(line) };
}

/**
 * 解析成 [{kind:'scene',time,place} | {kind:'env',text} | {kind:'turn',name,no,beats:[{kind:'say'|'act'|'think',text}]}]。
 * speaker：没写名字却带动作或心声的行归给谁；self：用户自己写的那一楼。
 */
export function parseStage(text, { speaker = '', self = false, names = [] } = {}) {
    const out = [];
    let who = null;
    const turn = (name, no) => { who = { kind: 'turn', name, no, beats: [] }; out.push(who); };
    if (self) turn('你', '0');
    for (const line of fold(text, self)) {
        const row = classify(line, { self, names });
        if (row.type === 'scene') {
            out.push({ kind: 'scene', time: row.time, place: row.place });
            who = null;
        } else if (row.type === 'env') {
            if (row.text) out.push({ kind: 'env', text: row.text });
            if (row.thinks.length) {
                if (!who) turn(speaker, '');
                who.beats.push(...row.thinks);
            }
        } else if (row.type === 'turn') {
            if (!self) turn(row.name, row.no);
            who.beats.push(...row.beats);
        } else {
            if (!who && !row.beats.some(b => b.kind === 'think' || speaker && b.kind === 'act')) { if (row.bare) out.push({ kind: 'env', text: row.bare }); continue; }
            if (!who) turn(speaker, '');
            who.beats.push(...row.beats);
        }
    }
    return out.filter(item => item.kind !== 'turn' || item.beats.length);
}

const strip = (line, options) => classify(line, options).bare;
const headOnly = line => { const name = NAME.exec(line); return !!name && name[0].length === line.length; };

/** { raw, mes }：raw 是整理成一行一件事的原文（含心声），mes 是能进请求的那一份。 */
export function stageText(text, options = {}) {
    const lines = fold(text, options.self);
    const bare = lines.map(line => strip(line, options)).filter(Boolean);
    // 只有心声的一段剥完只剩名字，名字也不留。
    const mes = bare.filter((line, i) => !headOnly(line) || (bare[i + 1] && !NAME.test(bare[i + 1]) && !SCENE.test(bare[i + 1])));
    return { raw: lines.join('\n'), mes: mes.join('\n') };
}

/**
 * 正文在酒馆里被手改过：没动的行沿用原来的心声；改过的行以新文字为准，按先后对上旧行，旧心声接在行尾。
 * 整行删掉的，心声跟着删。新写进去的心声同样剥掉。
 */
export function mergeEdited(raw, edited, options = {}) {
    const old = String(raw ?? '').split('\n').map(line => ({ line, bare: strip(line, options) }));
    const lines = [];
    let from = 0, changed = [];
    const thinks = item => scan(item.line).beats.filter(b => b.kind === 'think').map(b => ` *${b.text}*`).join('');
    function settle(to) {
        const replaced = old.slice(from, to);
        const owners = replaced.filter(item => item.bare);
        changed.forEach((line, i) => {
            const at = replaced.indexOf(owners[i]);
            const next = replaced.indexOf(owners[i + 1]);
            // 单独成行的心声归它上面那一行。
            lines.push(at < 0 || SCENE.test(line) ? line : line + replaced.slice(at, next < 0 ? undefined : next).map(thinks).join(''));
        });
        changed = [];
    }
    for (const line of fold(edited, options.self)) {
        const at = old.findIndex((item, i) => i >= from && item.bare === line);
        if (at < 0) { changed.push(line); continue; }
        let start = at, end = at + 1;
        if (!changed.length) while (start > from && !old[start - 1].bare) start--;
        while (end < old.length && !old[end].bare) end++;
        settle(start);
        lines.push(...old.slice(start, end).map(item => item.line));
        from = end;
    }
    settle(old.length);
    return stageText(lines.join('\n'), options);
}

/** 输入框的三种内容拼成一段。标记字符换成同形字，免得台词里的星号截断心声。 */
export function serializeBeats(beats) {
    return (beats ?? []).map(({ kind, text }) => {
        if (kind === 'say') return noStar(String(text ?? '')).trim();
        const body = noStar(plain(text));
        if (!body) return '';
        if (kind === 'think') return ` *${body}* `;
        if (kind !== 'act') throw new TypeError('未知的对戏内容：' + kind);
        return `（${body.replace(/[（(]/g, '〔').replace(/[）)]/g, '〕')}）`;
    }).join('').trim();
}

const optionsOf = row => ({ self: row.is_user === true, names: row.is_user && row.name ? [row.name] : [] });

/** 读一楼的对戏原文；不是对戏楼返回 null。 */
export function readStage(row) {
    const saved = row?.extra?.[STAGE_KEY];
    if (!saved) return null;
    return saved.mes === row.mes ? { raw: saved.raw, mes: saved.mes } : mergeEdited(saved.raw, row.mes, optionsOf(row));
}

export function stageItems(row) {
    const value = readStage(row);
    return value ? parseStage(value.raw, { ...optionsOf(row), speaker: row.name }) : [];
}

/** 手改过的对戏楼重新剥心声并写回当前候选。返回是否有改动。 */
export function scrubStage(row) {
    const saved = row?.extra?.[STAGE_KEY];
    if (!saved || saved.mes === row.mes) return false;
    const value = readStage(row);
    row.mes = value.mes;
    row.extra[STAGE_KEY] = { ...saved, ...value };
    if (row.is_user) row.extra.blueprintLiveMeetText = value.raw;
    const at = row.swipe_id ?? 0;
    if (Array.isArray(row.swipes)) row.swipes[at] = value.mes;
    if (row.swipe_info?.[at]) row.swipe_info[at].extra = JSON.parse(JSON.stringify(row.extra));
    return true;
}

const BLOCKS = /<(meow_FM|status|status_bar|statusbar|状态栏)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;

function withoutThinking(text, speaker) {
    const clean = stripThinking(text);
    if (clean) return clean;
    // 思考标签漏写闭合：从第一行角色名或场景行接着读，读不到就当没写正文。
    const lines = String(text ?? '').split(/\r?\n/).map(line => line.trim());
    if (!lines.some(line => /<Preprint\b/i.test(line))) return '';
    const at = lines.findIndex(line => NAME.exec(line)?.[1].trim() === speaker || SCENE.test(line));
    return at < 0 ? '' : lines.slice(at).join('\n');
}

/** 模型回复 → { raw, mes, capsule }。替用户演的部分从那里截断；没有可用正文时 mes 为空。 */
export function splitStageReply(text, { speaker = '', selfNames = [], fallbackSummary = true } = {}) {
    let capsule = '';
    const lines = [];
    for (const { keyword, body } of tokenize(withoutThinking(text, speaker).replace(BLOCKS, ''), 'stage')) {
        if (keyword === '摘要') capsule = body;
        else if (!keyword && body) {
            const named = /^([\p{L}\p{N}·]{1,24})\s*[:：]\s*(.+)$/u.exec(body);
            lines.push(named ? '【' + named[1] + '】' + named[2] : body);
        }
    }
    const mine = new Set(['你', '用户', ...selfNames].filter(name => name && name !== speaker));
    const cut = lines.findIndex(line => mine.has(NAME.exec(line)?.[1].trim()));
    const visible = cut < 0 ? lines : lines.slice(0, cut);
    let active = false;
    const canonical = visible.flatMap(line => {
        if (NAME.test(line)) active = true;
        else if (SCENE.test(line)) active = false;
        else if (speaker && !active && line && !ENV.test(line)) {
            active = true;
            return [`【${speaker}】${line}`];
        }
        return [line];
    });
    const value = stageText(canonical.join('\n'));
    capsule = scan(capsule.replace(TAGGED, '')).bare;
    if (!capsule && fallbackSummary) {
        // 模型漏写摘要时就地取第一句看得见的内容。
        const first = parseStage(value.mes, { speaker }).map(item => item.text ?? item.beats?.[0]?.text).find(Boolean) ?? '';
        capsule = first.length > 40 ? first.slice(0, 40) + '…' : first;
    }
    return { ...value, capsule };
}
