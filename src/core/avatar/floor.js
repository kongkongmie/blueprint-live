import { readFloor } from '../../storage/floor-replay.js';
import { reject, uuid } from '../floor/floor-context.js';
import { owner, setFace } from './state.js';
import { resolveChoice } from './choices.js';
import { safeImageSrc } from '../../media/sanitize.js';

// 选中的消息与手动事件按所在楼层及条目顺序重放，重抽不能越过后来手选的头像。
// ids 是属于这段正文的人；手选只对他们作数，移出正文的人用自己存档里的。
export function floorFaces(base, replay, loc, aliasOf, ids) {
    const changes = new Map();
    for (const m of replay.messages) {
        if (m.kind !== 'avatar' || m.from === 'me') continue;
        const id = aliasOf(loc, m.from === 'peer' ? m.threadId : m.from);
        const items = changes.get(m.entryId) ?? [];
        items.push({ id, avatar: m.avatar, at: m.createdAt, source: m.avatarSource });
        changes.set(m.entryId, items);
    }
    for (const e of replay.events) if (e.manualFace) changes.set(e.entryId, [{ ...e.manualFace, manual: true }]);
    if (!changes.size) return base;
    for (const row of loc.rows) {
        for (const entry of readFloor(row)?.entries ?? []) {
            for (const change of changes.get(entry.id) ?? []) {
                const id = aliasOf(loc, change.id);
                if (change.manual && id !== 'me' && !ids.includes(id)) continue;
                const person = owner(base, id);
                if (!person || (change.avatar && !safeImageSrc(change.avatar))) continue;
                setFace(person, change.avatar, change.at, !!change.manual);
                person.avatarSource = change.source;
            }
        }
    }
    return base;
}

/** 手动改的写成楼层里单独一条，换头像和改状态共用。make(at) 给出这条记录的内容。 */
export function manualEvent(floor, position) {
    return async (name, make, blocked) => {
        const { kernel, session, clock, locked, busy, changed } = floor;
        kernel.guard();
        const loc = position.scope();
        const status = position.status();
        if (!loc?.snapshot || !status.gated || status.readOnly || status.historical || busy()) throw reject(blocked);
        await locked(async () => {
            const result = await session.commit(loc.snapshot, { type: 'event', entry: {
                id: 'set:' + name + ':' + uuid(), events: [{ id: uuid(), ...make(clock.now()) }],
            } });
            if (!result.ok) throw reject('楼层变化或保存失败，请重试');
            changed();
        });
    };
}
export function manualFace(floor, position) {
    const write = manualEvent(floor, position);
    return (id, avatar) => write('avatar', at => ({ manualFace: { id, avatar, at } }), '请在最新楼空闲时换头像');
}

export async function resolveFloorFaces(ctx, prompt, bubbles, thread, messages) {
    const seen = new Set(), out = [];
    for (const bubble of bubbles) {
        if (bubble.kind !== 'avatarChoice') { out.push(bubble); continue; }
        const id = bubble.from || thread.id;
        const pick = prompt.avatarChoices?.pick(id, bubble.choice);
        if (!pick || seen.has(id)) continue;
        const state = ctx.getComposedState();
        const current = state.contacts[id];
        const before = prompt.faceContext.contacts[id];
        if (!current || !before) continue;
        state.contacts[id] = { ...before, avatarAuto: current.avatarAuto, avatarHold: current.avatarHold };
        const face = await resolveChoice(ctx, state, id, pick, messages);
        if (!face || face.avatar.startsWith('data:')) continue;
        seen.add(id);
        out.push({ ...face, from: bubble.from, speaker: bubble.speaker });
    }
    return out;
}
