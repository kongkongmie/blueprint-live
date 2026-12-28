import { makeId } from '../../storage/schema.js';
import { safeImageSrc } from '../../media/sanitize.js';
import { prepareAvatar } from '../avatar-upload.js';
import { owner, setFace, editBox } from './state.js';

/** 正在看的这个人，连同「在哪份存档、哪层楼」。改之前后各取一次，对不上就不写。 */
export function personAt({ kernel, store, getComposedState }, id) {
    const state = getComposedState();
    const person = owner(state, id);
    if (!person) throw new Error('找不到这位联系人');
    const { floor } = state;
    return { state, person, target: [store.getLifeId(), floor?.chatId, floor?.floorIndex, floor?.swipeId],
        readOnly: !kernel.isEnabled() || !!(floor?.readOnly || floor?.historical || floor?.generating) };
}

export function avatarApi(ctx) {
    const { kernel, clock, store, host, getComposedState, bus } = ctx;
    function inspect(id) {
        const { state, person, target, readOnly } = personAt(ctx, id);
        const { avatarBox = [] } = state;
        return {
            target, readOnly,
            current: person.avatar || '', auto: person.avatarAuto !== false, past: person.avatarPast ?? [],
            people: Object.values(state.contacts).filter(c => c.kind !== 'group').map(c => ({ id: c.id, name: c.remark || c.name })),
            rows: avatarBox.map(x => ({ ...x, used: [state.user, ...Object.values(state.contacts)].some(p => p.avatar === x.avatar) })),
        };
    }
    async function change(id, target, action, item = {}) {
        const verify = () => {
            kernel.guard();
            const info = inspect(id);
            if (info.readOnly || JSON.stringify(info.target) !== JSON.stringify(target)) throw new Error('请回到原来的最新聊天再改');
            return info;
        };
        let info = verify();
        if (action === 'add') {
            item = { ...item, id: makeId('face'), avatar: await prepareAvatar(item.file, host, verify, 'box-') };
            info = verify();
        }
        const manual = action === 'use';
        const avatar = safeImageSrc(item.avatar);
        if (manual && !info.past.includes(avatar) && avatar && !info.rows.some(x => x.avatar === avatar)) throw new Error('请重新选图');
        const { floor } = getComposedState();
        // 不属于这段正文的人换头像存进自己的存档，不跟着楼层走
        if (manual && floor?.gated && (id === 'me' || floor.threadIds.includes(id))) await ctx.floor.setAvatar(id, avatar);
        else await store.mutatePhone((p, settings) => {
            verify();
            const person = owner(p, id);
            if (manual) setFace(person, avatar, clock.now());
            else if (action === 'toggle' && id !== 'me') person.avatarAuto = !!item.auto;
            else editBox(p, action, item, getComposedState());
            if (action === 'add' && item.avatar.startsWith('/user/files/')) {
                (settings.drawImageFiles ??= {})[item.avatar.split('/').pop()] = clock.now();
            }
        });
        bus.emit('contact:changed', { contactId: id, avatar: true });
        if (id === 'me') bus.emit('world:changed', { identity: true });
        if (id === 'brain') bus.emit('brain:changed', {});
    }
    return { inspect, change };
}
