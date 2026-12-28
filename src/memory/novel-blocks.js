import { splitNovel } from './novel-format.js';

const LEVEL = /^(初级|中级|高级|特级|终局)$/;
const lines = text => String(text ?? '').split(/\r?\n/).map(line => line.trim()).filter(line => line && !/^无[。.]?$/.test(line));
const fields = line => line.split(/[|｜]/).map(field => field.trim());
const number = /^(\d+)\s*(?:[+＋]\s*(\d+))?$/;
const badge = value => /\p{Extended_Pictographic}/u.test(value ?? '');

function goals(text) {
    return lines(text).flatMap(line => {
        const [key, ...columns] = fields(line);
        const id = /^([*＊])?\s*(\d+)$/.exec(key);
        if (!id) {
            return /^\[.*\]$/.test(line) ? [{ name: fields(line.slice(1, -1)).join(' · ') }] : [];
        }
        const emoji = badge(columns[0]) || columns[0] === '' ? columns.shift() : '';
        const name = columns.shift() || `第 ${Number(id[2])} 项`;
        const levelIndex = columns.findIndex(value => LEVEL.test(value));
        const countIndex = columns.findIndex(value => /^\d+$/.test(value));
        return [{ id: Number(id[2]), hidden: !!id[1], emoji, name,
            condition: columns[0] && countIndex !== 0 && levelIndex !== 0 ? columns[0] : '',
            total: countIndex < 0 ? 1 : Math.max(1, Number(columns[countIndex])),
            level: columns[levelIndex] ?? '' }];
    });
}

export function timeline(text) {
    return lines(text).map(line => {
        const [lead, ...rest] = fields(line);
        if (lead === '今天') return { kind: 'today', date: rest[0], text: rest.slice(1).join(' · ') };
        const mark = lead[0];
        if (mark === '-' || mark === '－') return { kind: 'removed', text: [lead.slice(1), ...rest].join(' · ').trim() };
        if (['+', '＋', '>', '＞'].includes(mark)) {
            const value = lead.slice(1).trim();
            const dated = /^\d{4}-\d{1,2}-\d{1,2}$/.test(value);
            return { kind: mark === '>' || mark === '＞' ? 'promise' : 'event',
                date: dated ? value : '', text: (dated ? rest : [value, ...rest]).join(' · ') };
        }
        return { kind: 'event', text: [lead, ...rest].join(' · ') };
    });
}

export function isPlotBlock(tag) {
    return tag === '成就表' || tag === '成就' || tag === '时间线';
}

function achievements(text, definitions, progress) {
    return lines(text).flatMap(line => {
        const [key, ...rest] = fields(line);
        if (key === '彩蛋') {
            const emoji = badge(rest[0]) || rest[0] === '' ? rest.shift() : '';
            return [{ kind: 'egg', emoji, name: rest[0] || '彩蛋', condition: rest[1] ?? '' }];
        }
        const match = number.exec(key);
        if (!match) return [{ kind: 'note', name: fields(line.replace(/^\[|\]$/g, '')).join(' · ') }];
        const id = Number(match[1]), delta = match[2] == null ? null : Number(match[2]);
        const goal = definitions.get(id);
        const value = delta == null ? Infinity : (progress.get(id) ?? 0) + delta;
        progress.set(id, value);
        if (!goal) return [{ kind: 'note', name: `第 ${id} 项 · ${delta == null ? '已达成' : `进度 +${delta}`}` }];
        if (goal.hidden && value < goal.total) return [];
        const { emoji, name, condition, level, total } = goal;
        return [{ kind: 'goal', emoji, name, condition, level, ...(total > 1 && { total, value: Math.min(total, value) }) }];
    });
}

function resolve(parts, definitions, progress) {
    const tables = new Map();
    for (const part of parts.filter(part => part.tag === '成就表')) {
        const entries = goals(part.text);
        tables.set(part, entries);
        for (const goal of entries) if (goal.id != null) definitions.set(goal.id, goal);
    }
    return parts.map(part => {
        if (!isPlotBlock(part.tag)) return part;
        const { tag, title } = part;
        if (tag === '时间线') return { tag, title, plot: timeline(part.text) };
        if (tag === '成就') return { tag, title, plot: achievements(part.text, definitions, progress) };
        const entries = tables.get(part);
        return { tag, title, plot: { count: entries.length, hidden: entries.filter(goal => goal.hidden).length,
            entries: entries.filter(goal => !goal.hidden) } };
    });
}

// 当前候选由调用者提供。过去各楼以酒馆当前选中的 mes 为准。
export function resolveNovelBlocks(parts, earlier = []) {
    const definitions = new Map(), progress = new Map();
    for (const row of earlier) {
        if (row.is_user || !/<成就(?:表)?[\s>]/.test(row.mes ?? '')) continue;
        const blocks = [];
        splitNovel(row.mes, blocks);
        resolve(blocks, definitions, progress);
    }
    return resolve(parts, definitions, progress);
}
