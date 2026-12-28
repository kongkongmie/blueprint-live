import { readFloor } from '../../storage/floor-replay.js';
import { parse, record } from './protocol.js';
import { tokens } from './replay.js';

// 每个连续来源段独立落盘。同一批内按当时的知情人隔离，serial 仅作显示。
export function batches(view,thread,readers) {
    const groups = new Map();
    let size = 0;
    for (const f of view.all) {
        let last;
        for (const l of f.tail) {
            const scope = JSON.stringify([l.thread,l.readers]);
            if (!groups.has(scope)) groups.set(scope,{ jobs:[], inline:l.thread === thread
                && !!readers.length && readers.every(id => l.readers.includes(id)) });
            const group = groups.get(scope);
            if (!last || last.scope !== scope) {
                last = { kind:'phone',scope, floor:f,lines:[],ids:[],tokens:0 };
                group.jobs.push(last);
            }
            last.lines.push(l);
            last.ids.push(l.id);
            last.tokens += l.tokens;
            size += l.tokens;
            if (size >= 20000) break;
        }
        if (size >= 20000) break;
    }
    const result = [...groups.values()];
    let inline = false;
    for (const g of result) {
        if (inline) g.inline = false;
        inline ||= g.inline;
        g.input = g.jobs.map((j,i) => '第' + (i+1) + '段 · 正文 ' + j.floor.label + '\n'
            + j.lines.map(l => l.line).join('\n')).join('\n\n');
        g.rule = '共 ' + g.jobs.length + ' 段。严格按输入顺序，每段单独输出一个 <phone>…</phone>，空段也必须输出空标签。不得合并、编号或跨段写入。';
    }
    return result;
}

export function unpack(group,result,uuid) {
    if (result.truncated || ['length','max_tokens'].includes(result.finishReason)) throw Error('小总结截断，待重试');
    const text = result.text.trim();
    const matches = text.match(/<phone>[^<>]*<\/phone>/g) ?? [];
    if (matches.length !== group.jobs.length || text.replace(/<phone>[^<>]*<\/phone>/g,'').trim()) {
        throw Error('小总结分段不完整，已保留未覆盖原文');
    }
    return group.jobs.map((job,i) => ({
        index:job.floor.index, swipe:job.floor.row.swipe_id, version:readFloor(job.floor.row)?.version, mes:job.floor.row.mes, value:record(job,parse(matches[i],'phone'),uuid()),
    }));
}

export const uncovered = view => view.all.reduce((sum,f) => sum + tokens(f.tail),0);
