// 「我是谁」：每段人生有自己的名字、人设和头像，酒馆里换马甲不影响它；没定过就跟随酒馆当前人设。
// 同层手机属于正文，永远用酒馆当前人设。取用户名字一律走这里，别再直接读宿主。
import { setFace } from './avatar/state.js';
import { cleanNet, netOf } from './net-name.js';
import { safeImageSrc } from '../media/sanitize.js';
import { makeId } from '../storage/schema.js';
import { LiveError } from './errors.js';

const trimmed = value => String(value ?? '').trim();
/** 「我」是空白存档的占位，`<user>` 是酒馆的占位，都不算名字。 */
export const realName = value => { const name = trimmed(value); return /^(?:我|<user>|\{\{user\}\})$/i.test(name) ? '' : name; };
export const cleanIdentity = ({ name, persona, avatar } = {}) => ({
    name: realName(name).slice(0, 40), persona: trimmed(persona), avatar: safeImageSrc(trimmed(avatar)) || '',
});

export function tavernIdentity(host) {
    return cleanIdentity({ name: host.getUserName?.(), persona: host.getUserPersona?.(), avatar: host.getUserAvatar?.() });
}

/** 写进一份手机存档；动态里自己的署名跟着改，免得旧帖像别人发的。 */
export function writeIdentity(phone, { name, persona, avatar, netName }) {
    phone.user ??= {};
    if (netName !== undefined) phone.user.netName = cleanNet(netName);
    if (persona !== undefined) phone.user.persona = trimmed(persona);
    if (avatar !== undefined && phone.user.avatar !== avatar) setFace(phone.user, safeImageSrc(trimmed(avatar)), 0, false);
    const next = realName(name).slice(0, 40);
    if (!next) return;
    const before = realName(phone.user.displayName);
    phone.user.displayName = next;
    for (const post of phone.feed?.posts ?? []) {
        for (const item of [post, post.original, ...(post.comments ?? [])]) if (item?.author?.kind === 'me') item.author.name = next;
        if (before && post.likes) post.likes = post.likes.map(liker => (liker === before ? next : liker));
    }
}

export function createIdentity({ host, store }) {
    return function me(lifeId = store.getLifeId()) {
        const user = store.scoped(lifeId).getPhoneState()?.user ?? {};
        const own = lifeId == null ? '' : realName(user.displayName);
        return {
            own: !!own,
            name: own || (lifeId === 'brain' ? '对方' : realName(host.getUserName?.()) || realName(user.displayName)),
            // 自己定过身份的人生不再拿酒馆人设兜底：那可能是另一个人。
            get tavernPersona() { return own || lifeId === 'brain' ? '' : trimmed(host.getUserPersona?.()); },
            // 主脑只另记了「怎么叫我」，人还是酒馆里那个，头像照抓。
            get defaultAvatar() { return own && lifeId !== 'brain' ? '' : safeImageSrc(host.getUserAvatar?.() ?? ''); },
        };
    };
}

export function createIdentityApi(ctx) {
    const { host, store, kernel, bus, me } = ctx;
    const inLife = () => ![null, undefined, 'brain'].includes(store.getLifeId());
    return {
        getIdentity() {
            const user = ctx.getComposedState().user ?? {};
            const { own, name, defaultAvatar } = me();
            const customAvatar = safeImageSrc(user.avatar ?? '');
            return { own, name, netName: netOf(user), persona: user.persona ?? '', avatar: customAvatar || defaultAvatar, customAvatar, defaultAvatar, editable: inLife() };
        },
        async setIdentity(patch = {}) {
            kernel.guard();
            if (patch.name !== undefined && !inLife()) throw new LiveError('rejected', '剧情里的手机跟随酒馆人设，请在酒馆里改名');
            if (patch.name !== undefined && !realName(patch.name)) throw new LiveError('rejected', '请写下名字');
            if (trimmed(patch.netName) && !cleanNet(patch.netName)) throw new LiveError('rejected', '网名里要有字');
            if (trimmed(patch.avatar) && !safeImageSrc(trimmed(patch.avatar))) throw new LiveError('rejected', '头像格式不支持');
            const lifeId = store.getLifeId(), face = ctx.getComposedState().user?.avatar ?? '';
            if (patch.avatar !== undefined && lifeId == null && ctx.floor.status().gated) {
                if (face !== patch.avatar) await ctx.floor.setAvatar('me', safeImageSrc(patch.avatar));
                patch = { ...patch, avatar: undefined };
            }
            await store.mutatePhone(phone => writeIdentity(phone, patch));
            if (trimmed(patch.avatar) && trimmed(patch.avatar) !== face) bus.emit('feats:did', { act: 'face' });
            bus.emit('world:changed', { identity: true });
            if (lifeId != null) bus.emit('lives:changed', { lifeId });
        },
        /** 可以直接拿来用的身份：酒馆人设在前，别的人生里的我在后；同名同人设只留一份。 */
        listIdentities({ all = false } = {}) {
            kernel.guardSession();
            const seen = new Set();
            const out = [];
            const push = (from, label, raw, id) => {
                const item = cleanIdentity(raw);
                const key = item.name + '\n' + item.persona;
                if (!all && (!item.name || seen.has(key))) return;
                seen.add(key);
                out.push({ from, label, id, ...item });
            };
            for (const item of host.listPersonas?.() ?? []) push('tavern', item.title || '酒馆人设', item);
            for (const [id, life] of Object.entries(store.getSettings().lives ?? {})) {
                if (all || id !== store.getLifeId()) {
                    const user = life.phone.user;
                    const who = me(id);
                    push('life', life.name, { name: who.name, persona: user?.persona || who.tavernPersona, avatar: user?.avatar || who.defaultAvatar }, id);
                }
            }
            for (const [id, item] of Object.entries(store.getSettings().spareIdentities ?? {})) {
                push('spare', '备用身份', item, id);
            }
            return out;
        },
        async saveIdentity({ from, id }, raw) {
            kernel.guard();
            const item = cleanIdentity(raw);
            if (!item.name) throw new LiveError('rejected', '请写下名字');
            if (trimmed(raw.avatar) && !item.avatar) throw new LiveError('rejected', '头像格式不支持');
            await store.mutateSettings(settings => {
                kernel.guard();
                if (from === 'life' && Object.hasOwn(settings.lives, id)) {
                    writeIdentity(settings.lives[id].phone, item);
                } else if (from === 'spare' && (id == null || Object.hasOwn(settings.spareIdentities ?? {}, id))) {
                    (settings.spareIdentities ??= {})[id ?? makeId('identity')] = item;
                } else throw new LiveError('rejected', '这份身份已变更，请重新打开');
            });
            if (from === 'life') bus.emit('lives:changed', { lifeId: id });
            bus.emit('world:changed', { identity: true });
        },
        async removeSpareIdentity(id, { confirm = false } = {}) {
            kernel.guard();
            if (!confirm) throw new LiveError('rejected', '请先确认删除备用身份');
            await store.mutateSettings(settings => {
                kernel.guard();
                delete settings.spareIdentities?.[id];
            });
            bus.emit('world:changed', { identity: true });
        },
        tavernIdentity: () => tavernIdentity(host),
    };
}
