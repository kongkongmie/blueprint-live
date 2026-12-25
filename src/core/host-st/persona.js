export function createPersona({ ctx, win }) {
    return {
        getUserName: () => ctx().name1 ?? '',
        /** 酒馆里存着的全部 <user> 人设（只读），给人生挑身份用。 */
        listPersonas() {
            const c = ctx();
            const { personas = {}, persona_descriptions: details = {} } = c.powerUserSettings ?? {};
            return Object.entries(personas).filter(([, name]) => name && name !== '[Unnamed Persona]').map(([id, name]) => ({
                name, title: details[id]?.title ?? '', persona: details[id]?.description ?? '',
                avatar: typeof c.getThumbnailUrl === 'function' ? c.getThumbnailUrl('persona', id) : `/User Avatars/${encodeURIComponent(id)}`,
            }));
        },
        /** 当前酒馆 <user> 人设默认头像地址（只读）。 */
        getUserAvatar() {
            const c = ctx();
            const selectedId = win.document?.querySelector?.('#user_avatar_block .avatar-container.selected')?.dataset?.avatarId ?? '';
            try {
                const preset = win.BlueprintNPC?.me?.();
                const mine = preset || (!selectedId && Array.from(win.document?.querySelectorAll?.('#chat .mes[is_user="true"] .avatar img') ?? []).at(-1)?.src);
                if (mine) {
                    const u = new URL(mine, win.location.href);
                    if (u.origin === win.location.origin) return u.pathname.replace('/User%20Avatars/', '/User Avatars/') + u.search;
                }
            } catch { /* 旧版宿主 */ }
            const personas = c.powerUserSettings?.personas ?? {};
            const name1 = String(c.name1 ?? '').trim();
            const byName = name1 ? (Object.entries(personas).find(([, n]) => n === name1)?.[0] ?? '') : '';
            const id = String(selectedId || c.chatMetadata?.persona || byName || c.powerUserSettings?.default_persona || '').trim();
            if (!id) return '';
            if (typeof c.getThumbnailUrl === 'function') return String(c.getThumbnailUrl('persona', id) || '');
            return `/User Avatars/${encodeURIComponent(id)}`;
        },
        /** 酒馆角色卡 <char> 默认头像地址（只读）。 */
        getCharAvatar(name = '', homeChatAvatar = '') {
            const c = ctx();
            let file = '';
            if (name) {
                const matches = (c.characters ?? []).filter(x => x?.name === name);
                const ch = matches.find(x => x.avatar === homeChatAvatar) ?? matches[0];
                file = String(ch?.avatar ?? '').trim();
            }
            if (!file) file = String(homeChatAvatar ?? '').trim();
            if (!file && c.characterId != null && c.characterId !== '') {
                const cur = (c.characters ?? [])[c.characterId];
                if (!name || cur?.name === name) file = String(cur?.avatar ?? '').trim();
            }
            if (!file) return '';
            if (typeof c.getThumbnailUrl === 'function') return String(c.getThumbnailUrl('avatar', file) || '');
            return `/characters/${encodeURIComponent(file)}`;
        },
    };
}
