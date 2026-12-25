// 表情包管理视图模型（纯逻辑，无 DOM）：展示全局全部包（含已停用）与单个联系人的包启用及顺序。
import { BUILTIN_PACKS, PACK_ART_ID, normalizePack } from '../stickers/library.js';

export function buildStickerCatalog(data, contactId = null) {
    const st = data.getSettings().stickers ?? {};
    const disabled = new Set(st.disabledPackIds ?? []);
    const artNames = data.listStickers?.() ?? [];
    const art = { id: PACK_ART_ID, name: '手绘表情', author: '版式包', builtin: true, items: artNames };
    const user = (st.userPacks ?? []).flatMap(p => { try { return [{ ...normalizePack(p), builtin: false }]; } catch { return []; } });
    const builtins = BUILTIN_PACKS.map(p => ({ ...p, builtin: true }));

    const byId = new Map([art, ...builtins, ...user].map(p => [p.id, p]));
    const order = [...(st.order ?? [])].filter(id => byId.has(id));
    for (const p of user) if (!order.includes(p.id)) order.unshift(p.id);
    for (const id of byId.keys()) if (!order.includes(id)) order.push(id);

    const globalPacks = order.map(id => {
        const p = byId.get(id);
        return {
            id: p.id,
            name: p.name,
            author: p.author ?? '',
            builtin: !!p.builtin,
            count: p.items?.length ?? 0,
            enabled: !disabled.has(p.id),
            canDelete: !p.builtin && p.id !== PACK_ART_ID,
            canExport: p.id !== PACK_ART_ID,
        };
    });

    const contact = contactId ? data.getContact(contactId) : null;
    const customIds = Array.isArray(contact?.stickerPackIds) ? contact.stickerPackIds : null;
    let contactPacks = null;
    if (contact) {
        if (customIds) {
            const seen = new Set();
            contactPacks = [];
            for (const pid of customIds) {
                const gp = globalPacks.find(x => x.id === pid);
                if (gp && !seen.has(pid)) { seen.add(pid); contactPacks.push({ ...gp, enabled: true }); }
            }
            for (const gp of globalPacks) {
                if (!seen.has(gp.id)) contactPacks.push({ ...gp, enabled: false });
            }
        } else {
            contactPacks = globalPacks.map(gp => ({ ...gp }));
        }
    }

    return {
        globalPacks,
        disabledPackIds: [...disabled],
        sameNameRandom: !!st.sameNameRandom,
        includeNsfw: st.includeNsfw !== false,
        sampleSize: Number(st.sampleSize) || 20,
        contactCustom: !!customIds,
        contactPacks,
    };
}
