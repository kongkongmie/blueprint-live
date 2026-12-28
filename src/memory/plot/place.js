import { project, compose, limits } from './replay.js';

export function preview(rows, type, rules, user) {
    const replace = ['swipe','regenerate'].includes(type) && !rows.at(-1)?.is_user;
    const view = project(replace ? rows.slice(0,-1) : rows,user);
    const window = compose(view,limits(rules?.plot));
    const { blocks, ...meta } = window;
    // 仅闭包持有宿主行，预览不暴露原聊天。
    const place = ({ chat, dryRun }) => {
        if (dryRun || !meta.text || !Array.isArray(chat)) return;
        const holder = chat.find(m => m.role === 'system' && typeof m.content === 'string' && m.content.includes(meta.text));
        if (!holder) return;
        const moves = new Map(), rest = [meta.summary];
        for (const [f, block] of [...blocks].sort(([a],[b]) => a.index-b.index)) {
            const matches = chat.filter(m => m.role === 'assistant' && typeof m.content === 'string'
                && f.row.mes?.trim() && m.content.trim() === f.row.mes.trim());
            if (matches.length !== 1 || view.all.some(g => g !== f && g.row.mes === f.row.mes)) rest.push(block);
            else if (moves.has(matches[0])) rest.push(block);
            else moves.set(matches[0],block);
        }
        holder.content = holder.content.replace(meta.text, () => rest.filter(Boolean).join('\n'));
        if (!holder.content.trim()) chat.splice(chat.indexOf(holder),1);
        for (const [m,content] of moves) chat.splice(chat.indexOf(m)+1,0,{ role:'system', content });
    };
    return { meta, place };
}
