import { safeImageSrc } from '../../media/sanitize.js';

export const MANUAL_HOLD = 60 * 60 * 1000;
export const owner = (state, id) => id === 'me' ? state.user : state.contacts?.[id];
export const canChange = (person, now) => !!person && person.avatarAuto !== false && !(person.avatarHold > now);

export function setFace(person, avatar, now, manual = true) {
    if (person.avatar !== avatar) {
        const previous = person.avatar || '';
        person.avatarPast = [previous, ...(person.avatarPast ?? []).filter(src => src !== previous && src !== avatar)];
        person.avatar = avatar;
    }
    person.avatarAt = now;
    if (manual) {
        person.avatarHold = now + MANUAL_HOLD;
        delete person.avatarSource;
    }
}

// 存档里的消息列表是冻结的，换头像的记录找过一次就记着，不必每次取状态都翻全部聊天。
const found = new WeakMap();
function faceChanges(list) {
    if (!list) return [];
    const known = found.get(list);
    if (known) return known;
    const changes = list.filter(m => m?.kind === 'avatar' && m.from !== 'me' && safeImageSrc(m.avatar));
    if (Object.isFrozen(list)) found.set(list, changes);
    return changes;
}

// 只操作组合视图。分支切走、删除消息、撤销删除均由原线程决定，不向联系人回写。
export function replayFaces(contacts, threads) {
    const changes = [];
    for (const thread of Object.values(threads ?? {})) {
        for (const list of [thread.archivedFaces, thread.hotMessages]) changes.push(...faceChanges(list));
    }
    for (const m of changes.sort((a, b) => a.createdAt - b.createdAt)) {
        const person = contacts[m.from];
        if (!person) continue;
        if (person.avatarHold && m.createdAt <= person.avatarHold - MANUAL_HOLD) {
            // 手动选择优先。更早的自动头像仍可换回，但只从当前分支读取。
            if (m.avatar !== person.avatar && !person.avatarPast?.includes(m.avatar)) (person.avatarPast ??= []).push(m.avatar);
            continue;
        }
        setFace(person, m.avatar, m.createdAt, false);
        person.avatarSource = m.avatarSource;
    }
    return contacts;
}

export function editBox(phone, action, item, view) {
    const box = phone.avatarBox ??= [];
    let row = box.find(x => x.id === item.id);
    if (action === 'remove') {
        if (!row) return;
        if (!item.confirm && [view.user, ...Object.values(view.contacts)].some(person => person?.avatar === row.avatar)) {
            throw new Error('这张有人在用，移出后仍会保留头像');
        }
        phone.avatarBox = box.filter(x => x !== row);
        for (const x of box) if (x.pair === row.id) delete x.pair;
        return;
    }
    if (action === 'add') {
        if (!item.avatar) throw new Error('没有读到图片');
        box.push(row = { id: item.id, avatar: item.avatar });
    }
    if (!row) throw new Error('这张图已移出');
    let name = String(item.name || '').trim();
    if (!name) {
        let n = box.length;
        while (box.some(x => x.name === '留影' + n)) n++;
        name = '留影' + n;
    }
    if (name.length > 16 || /[\r\n{}<>｜|]/.test(name) || name === '刚收到的图') throw new Error('请换个简短的名字，最多 16 字');
    if (box.some(x => x !== row && x.name === name)) throw new Error('这个名字已有了，换个名字吧');
    if (item.only && !view.contacts[item.only]) throw new Error('找不到这位联系人');
    row.name = name;
    row.only = item.only || '';
    const other = box.find(x => x !== row && x.id === item.pair);
    for (const x of box) if (x.pair === row.id || (other && x.pair === other.id)) delete x.pair;
    delete row.pair;
    if (other) { row.pair = other.id; other.pair = row.id; }
}
