import { chatImageSrc } from '../../media/sanitize.js';
import { canChange } from './state.js';
import { prepareAvatar } from '../avatar-upload.js';

const last = '刚收到的图';
const visible = (x, id) => /^(?:\/(?!\/)|data:image\/)/.test(x.avatar) && (!x.only || x.only === id);
const recent = messages => messages.filter(m => !m.displayHidden && m.deliveryState !== 'failed')
    .slice(-8).findLast(m => m.from === 'me' && m.kind === 'image' && chatImageSrc(m.src, true));

// 本次请求的名字绑定到图的编号，避免请求途中同名替换、追加消息把指代错移。
export function choicesFor(state, threadId, now, messages = state.threads?.[threadId]?.hotMessages ?? [], group = state.groups?.[threadId]) {
    const ids = group?.participantIds ?? [threadId];
    const image = recent(messages);
    const box = state.avatarBox ?? [];
    const allowed = ids.filter(id => canChange(state.contacts?.[id], now));
    const mine = box.find(x => x.avatar && x.avatar === state.user?.avatar);
    const rows = box.filter(x => allowed.some(id => visible(x, id))).reverse()
        .sort((a, b) => Number([mine?.id, mine?.pair].includes(b.id)) - Number([mine?.id, mine?.pair].includes(a.id))).slice(0, 12);
    const options = new Map(), menus = new Map();
    for (const id of allowed) {
        const c = state.contacts[id];
        const list = rows.filter(x => visible(x, id));
        if (!image && !list.some(x => x.avatar !== c.avatar)) continue;
        const names = list.map(x => {
            const pair = list.find(y => y.id === x.pair);
            return x.name + (pair ? '（与' + pair.name + '成对）' : '') + (x === mine ? '〔对方在用〕' : '') + (x.avatar === c.avatar ? '〔当前〕' : '');
        });
        if (image) {
            const desc = String(image.vision?.caption || image.desc || '').replace(/[\r\n]+/g, ' ').slice(0, 48);
            names.push(last + (desc ? '（' + desc + '）' : ''));
        }
        const line = '可选头像：' + names.join('、');
        if (!menus.has(line)) menus.set(line, []);
        menus.get(line).push(c.name);
        options.set(id, new Map([...list.map(x => [x.name, { id: x.id, name: x.name }]),
            ...(image ? [[last, { source: image.id, name: last }]] : [])]));
    }
    const lines = [...menus].map(([menu, names]) => (group ? names.join('、') + ' ' : '') + menu);
    let sent = false;
    return {
        render(tpl) {
            sent = lines.length > 0;
            return sent && tpl('avatar_rules', { choices: lines.join('\n') });
        },
        pick: (id, name) => sent && options.get(id)?.get(name),
    };
}

export function chosenFace(state, id, pick, now, messages, copy) {
    const person = state.contacts?.[id];
    if (!pick || !canChange(person, now)) return;
    if (pick.source) {
        const image = messages?.find(m => m.id === pick.source && m.kind === 'image' && m.from === 'me' && !m.displayHidden);
        if (!image || person.avatarSource === image.id) return;
        return copy && { kind: 'avatar', avatar: copy, avatarSource: image.id, faceName: image.vision?.caption?.slice(0, 36) || image.desc?.slice(0, 36) || '' };
    }
    const row = state.avatarBox?.find(x => x.id === pick.id && x.name === pick.name && visible(x, id));
    if (row && row.avatar !== person.avatar) return { kind: 'avatar', avatar: row.avatar, faceName: row.name };
}

export async function resolveChoice(ctx, state, id, pick, messages) {
    if (!pick || !ctx.kernel.isEnabled()) return;
    let copy;
    if (pick.source) {
        try {
            const src = chatImageSrc(messages.find(m => m.id === pick.source && m.kind === 'image' && m.from === 'me')?.src, true);
            if (!src || !canChange(state.contacts[id], ctx.clock.now())) return;
            const data = src.startsWith('data:') ? src : await ctx.host.readBackupImage(src);
            const [type, bytes] = data.split(',');
            const blob = new Blob([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))], { type: type.slice(5).split(';')[0] });
            copy = await prepareAvatar(blob, ctx.host, () => ctx.kernel.guard());
        } catch { return; }
    }
    return chosenFace(state, id, pick, ctx.clock.now(), messages, copy);
}
