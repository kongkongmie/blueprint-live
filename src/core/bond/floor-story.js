import { storyBondNotes } from '../../memory/bond-lines.js';
import { resolvePrompt } from '../../memory/prompts.js';

export function storyBondEvents(rows, through, contacts, ids) {
    const events = [];
    for (let floorIndex = 0; floorIndex <= through; floorIndex++) {
        const row = rows[floorIndex];
        if (!row || row.is_user || row.is_system || row.is_hidden || row.extra?.isHidden) continue;
        for (const [order, { name, act }] of storyBondNotes(row.mes).entries()) {
            const matches = ids.filter(id => {
                const c = contacts[id];
                return c && c.kind !== 'group' && !c.isBrain && id !== 'brain'
                    && [c.name, c.remark, ...(c.aliases ?? [])].includes(name);
            });
            if (matches.length !== 1) continue;
            if (act.kind === 'request') {
                const id = 'story-apply:' + JSON.stringify([row.send_date ?? floorIndex, row.swipe_id ?? 0, order, matches[0], act.lines]);
                const at = Number(row.send_date) || Date.parse(row.send_date) || 0;
                events.push({ floorIndex, threadId: matches[0], bond: { storyRequest: { id, lines: act.lines, at } } });
                continue;
            }
            const theirs = { block: 'blocked', delete: 'deleted', restore: 'ok' }[act.kind];
            const at = Number(row.send_date) || Date.parse(row.send_date) || 0;
            const id = 'story-bond:' + JSON.stringify([row.send_date ?? floorIndex, row.swipe_id ?? 0, order, matches[0], theirs]);
            events.push({ id, at, floorIndex, threadId: matches[0], bond: { theirs, until: 0, resetFound: true } });
        }
    }
    return events;
}

export function storyBondPrompt(bonds, contacts, settings) {
    const lines = [];
    for (const [id, bond] of bonds) {
        const name = contacts[id]?.name;
        if (!name) continue;
        const directions = [];
        if (bond.mine !== 'ok') directions.push(`<user>${bond.mine === 'blocked' ? '拉黑了' : '删除了'}${name}`);
        if (bond.theirs !== 'ok') directions.push(`${name}${bond.theirs === 'blocked' ? '拉黑了' : '删除了'}<user>${bond.found ? '' : '（<user>尚未发现）'}`);
        if (directions.length) lines.push(`手机关系：${directions.join('；')}。`);
    }
    if (settings.rules.bondByThem !== false) lines.push(resolvePrompt('bond_story', settings).text);
    if ([...bonds.values()].some(b => b.mine !== 'ok')) lines.push(resolvePrompt('bond_story_request', settings).text);
    return lines.filter(Boolean).join('\n');
}
