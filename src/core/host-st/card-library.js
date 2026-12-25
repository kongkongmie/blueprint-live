const EMBEDDED_BOOK = '__embedded__';
const estTok = text => { let n = 0; for (const ch of String(text)) n += ch.codePointAt(0) >= 0x2e80 ? 1 : 0.3; return Math.ceil(n); };
const asList = v => (Array.isArray(v) ? v : (typeof v === 'string' && v ? [v] : []));

/** 世界书条目归一化：兼容数组 / 对象 map、uid|id、comment|name|keys[0]、keys|key、enabled===false|disable===true。 */
function normalizeBookEntries(rawEntries, bookName) {
    const rows = Array.isArray(rawEntries) ? rawEntries : (rawEntries && typeof rawEntries === 'object' ? Object.values(rawEntries) : []);
    const out = rows.filter(e => e && typeof e === 'object').map((e, idx) => {
        const keys = asList(e.keys ?? e.key).map(String).filter(Boolean);
        const content = String(e.content ?? '');
        const title = String(e.comment || e.name || keys[0] || `条目 ${e.uid ?? e.id ?? idx}`);
        const disabled = e.enabled === false || e.disable === true;
        return {
            uid: String(e.uid ?? e.id ?? idx), book: bookName, title, keys, content, constant: !!e.constant, disabled,
            chars: content.length, estTokens: estTok(content), _order: Number(e.displayIndex ?? e.insertion_order ?? e.order ?? idx),
        };
    });
    out.sort((a, b) => a._order - b._order);
    return out.map(({ _order, ...rest }) => rest);
}

export function createCardSource(getContext) {
    return {
        async listCards() {
            const c = getContext();
            return (c.characters ?? []).filter(x => x?.name && x.avatar)
                .map(x => ({ name: String(x.name), avatar: String(x.avatar), avatarUrl: String(c.getThumbnailUrl?.('avatar', x.avatar) ?? '') }));
        },
        async readCard(avatar) {
            const c = getContext();
            const index = (c.characters ?? []).findIndex(x => x?.avatar === avatar);
            if (index < 0) throw Object.assign(new Error('角色卡不见了'), { code: 'LIFE_SOURCE' });
            if (c.characters[index].shallow) await c.unshallowCharacter?.(index);
            const card = getContext().characters.find(item => item?.avatar === avatar);
            if (!card || card.shallow) throw Object.assign(new Error('角色卡详情未载入'), { code: 'LIFE_SOURCE' });
            return { name: String(card.name), avatar: String(card.avatar), description: String(card.description ?? card.data?.description ?? '') };
        },
    };
}


export function createCardLibrary({ ctx }) {
    return {
        /** 正文里「已认识」的角色（主卡 / 群成员）：只读名字与简介，不存副本。 */
        getStoryCharacters() {
            const c = ctx();
            const out = [];
            const push = ch => { if (ch?.name) out.push({ name: String(ch.name), description: [ch.description, ch.personality].filter(Boolean).join('\n').trim(), avatar: ch.avatar ?? '' }); };
            if (c.groupId != null && c.groupId !== '') {
                const group = (c.groups ?? []).find(g => g.id === c.groupId);
                for (const avatar of group?.members ?? []) push((c.characters ?? []).find(ch => ch.avatar === avatar));
            } else if (c.characterId != null && c.characterId !== '') push((c.characters ?? [])[c.characterId]);
            return out;
        },
        // —— 角色卡设定卡组（P3）：全部严格只读，绝不修改酒馆原卡或世界书
        /** 当前聊天的角色卡原料：字段 / 绑定世界书 / 卡内嵌世界书。无卡返回 null。 */
        getCardRawSources() {
            const c = ctx();
            const chars = c.characters ?? [];
            let ch = null;
            const isGroup = c.groupId != null && c.groupId !== '';
            if (isGroup) {
                const group = (c.groups ?? []).find(g => g.id === c.groupId);
                for (const avatar of group?.members ?? []) { ch = chars.find(x => x.avatar === avatar); if (ch?.name) break; }
            } else if (c.characterId != null && c.characterId !== '') ch = chars[c.characterId];
            if (!ch?.name) return null;
            const spec = [
                ['char_desc', '角色描述', ch.description ?? ch.data?.description],
                ['char_personality', '性格', ch.personality ?? ch.data?.personality],
                ['char_scenario', '场景', ch.scenario ?? ch.data?.scenario],
                ['char_first_mes', '开场白', ch.first_mes ?? ch.data?.first_mes],
                ['char_mes_example', '对话示例', ch.mes_example ?? ch.data?.mes_example],
            ];
            const fields = spec.filter(([, , v]) => String(v ?? '').trim()).map(([id, label, v]) => {
                const content = String(v);
                return { id, label, content, chars: content.length, estTokens: estTok(content), defaultRole: 'world' };
            });
            const bound = [];
            const seen = new Set();
            const add = (name, label, scope) => {
                const n = String(name ?? '').trim();
                if (!n || seen.has(n)) return;
                seen.add(n);
                bound.push({ name: n, label, scope });
            };
            const rawBookEntries = ch.data?.character_book?.entries;
            const embeddedEntries = normalizeBookEntries(rawBookEntries, EMBEDDED_BOOK);
            const embeddedBook = embeddedEntries.length ? { name: EMBEDDED_BOOK, entries: embeddedEntries } : null;
            if (embeddedBook) { seen.add(EMBEDDED_BOOK); bound.push({ name: EMBEDDED_BOOK, label: '卡内嵌世界书', scope: 'embedded' }); }
            add(ch.data?.extensions?.world, '角色主世界书', 'char_primary');
            const charLore = c.worldInfo?.charLore ?? c.world_info?.charLore ?? [];
            const avatarKey = String(ch.avatar ?? '');
            for (const item of Array.isArray(charLore) ? charLore : []) {
                if (item && (item.name === avatarKey || item.name === avatarKey.replace(/.[^.]+$/, ''))) {
                    for (const b of asList(item.extraBooks)) add(b, '角色附加世界书', 'char_extra');
                }
            }
            for (const b of asList(c.chatMetadata?.world_info)) add(b, '当前聊天世界书', 'chat');
            for (const b of asList(c.worldInfo?.globalSelect ?? c.world_info?.globalSelect)) add(b, '启用的全局世界书', 'global');
            return {
                charName: String(ch.name), avatar: String(ch.avatar ?? ''), isGroup,
                chatId: String(c.getCurrentChatId?.() ?? c.chatId ?? ''), fields, boundBooks: bound, embeddedBook,
            };
        },
        /** 世界书目录：当前角色相关（bound）与酒馆全部（all）。 */
        listWorldBooks() {
            const c = ctx();
            const raw = this.getCardRawSources();
            const all = [...new Set(asList(c.getWorldInfoNames?.()).map(String).filter(Boolean))];
            return { bound: (raw?.boundBooks ?? []).map(b => ({ ...b })), all };
        },
        /** 只读取某本世界书的条目（不改任何东西）。不存在 / 出错 = 空书。 */
        async readWorldBook(bookName) {
            const name = String(bookName ?? '');
            if (name === EMBEDDED_BOOK) return { name: EMBEDDED_BOOK, entries: this.getCardRawSources()?.embeddedBook?.entries ?? [] };
            try {
                const data = await ctx().loadWorldInfo?.(name);
                return { name, entries: normalizeBookEntries(data?.entries, name) };
            } catch { return { name, entries: [] }; }
        },
    };
}
