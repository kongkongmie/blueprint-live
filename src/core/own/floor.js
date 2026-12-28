// 同层：改动写在楼层里，按楼层和条目顺序重放。模型改的跟着候选走，手动改的是单独一条。
import { owner } from '../avatar/state.js';
import { manualEvent } from '../avatar/floor.js';
import { OWN_KEYS, setOwn } from './state.js';

export function floorOwn(base, replay, loc, aliasOf, ids) {
    for (const { own } of replay.events) {
        if (!own) continue;
        const id = aliasOf(loc, own.id);
        const person = ids.includes(id) ? owner(base, id) : null; // 移出正文的人用自己存档里的
        if (person) for (const key of OWN_KEYS) if (key in own) setOwn(person, key, own[key], own.at, !!own.manual);
    }
    return base;
}

export function manualOwn(floor, position) {
    const write = manualEvent(floor, position);
    return (id, key, text) => write('own', at => ({ own: { id, [key]: text, at, manual: true } }), '请在最新楼空闲时再改');
}
