import { takeBond } from './bond-lines.js';

export function bondRelationship(bond, charName) {
    const describe = (state, from, to) => state === 'blocked' ? from + '拉黑了' + to
        : state === 'deleted' ? from + '删除了好友' + to : '';
    return [
        describe(bond?.mine, '<user>', charName),
        describe(bond?.theirs, charName, '<user>'),
        bond?.theirs && bond.theirs !== 'ok' && !bond.found ? '<user>尚未发现' : '',
    ].filter(Boolean).join('；');
}

export function visibleBondStream(raw) {
    // 尾行还在接收时，暂缓显示可能成为关系指令的前缀。
    const safe = raw.replace(/(?:^|\r?\n)([^\r\n]*)$/, (line, tail) => {
        const prefix = tail.trim().replace(/^(?:[-+*•·]\s*|\d+[.)、．）]\s*)+/, '').replace(/^[\[［【]\s*/, '');
        return ['移出黑名单', '加回好友'].some(word => word.startsWith(prefix)) ? '' : line;
    });
    return takeBond(safe).text;
}
