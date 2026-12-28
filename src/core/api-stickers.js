// api 子模块：表情包（列出 / 解析 / 自装 / 导入导出 / 排序 / 按联系人启用）。图片地址一律经内核消毒，版式包不自己拼 URL。
import { isBuiltinPackId, normalizePack } from '../stickers/library.js';
import { LiveError } from './errors.js';

export function createStickersApi({ store, bus, getSettings, getComposedState, stickers }) {
    const contactOf = id => (id ? getComposedState().contacts[id] ?? null : null);
    const changed = extra => bus.emit('stickers:changed', extra ?? {});
    const wrap = fn => { try { return fn(); } catch (e) { throw new LiveError('rejected', e.message); } };

    return {
        /** 这个联系人可用的表情包（按顺序），每个表情带 stickerId / src（已消毒；手绘表情 src 为空由版式包画）。 */
        listStickerPacks: (contactId = null) => stickers.listForContact(contactOf(contactId)),
        /** 渲染用：优先按 stickerId 精确取；旧消息只有名字时按联系人包顺序回落。 */
        resolveSticker(ref, contactId = null) {
            if (!ref) return null;
            if (ref.words) return { stickerId: '', packId: '', name: ref.sticker, category: '', src: '', missing: true };
            const byId = typeof ref === 'object' ? ref.stickerId : (String(ref).includes('/') ? ref : null);
            const name = typeof ref === 'object' ? ref.sticker : ref;
            return (byId && stickers.resolveId(byId)) || stickers.resolve(name, contactOf(contactId));
        },
        async installStickerPack(raw) {
            const pack = wrap(() => normalizePack(raw));
            await store.mutateSettings(s => {
                const packs = s.stickers.userPacks ?? [];
                const source = pack.id;
                let importedFrom = packs.find(p => p.id === pack.id)?.importedFrom;
                if (isBuiltinPackId(source)) {
                    importedFrom = source;
                    const previous = packs.find(p => p.importedFrom === source && !isBuiltinPackId(p.id));
                    pack.id = previous?.id ?? source + '-user';
                    if (!previous) {
                        for (let n = 2; isBuiltinPackId(pack.id) || packs.some(p => p.id === pack.id); n++) {
                            pack.id = source + '-user-' + n;
                        }
                    }
                }
                s.stickers.userPacks = packs.filter(p => p.id !== pack.id);
                s.stickers.userPacks.push({ ...pack, ...(importedFrom && { importedFrom }) });
                if (!s.stickers.order.includes(pack.id)) s.stickers.order.unshift(pack.id); // 我的优先
            });
            changed({ packId: pack.id, op: 'installed' });
            return pack;
        },
        async removeStickerPack(packId) {
            const had = (getSettings().stickers?.userPacks ?? []).some(p => p.id === packId);
            if (!had) throw new LiveError('rejected', '只能删除自己装的表情包');
            await store.mutateSettings(s => {
                s.stickers.userPacks = s.stickers.userPacks.filter(p => p.id !== packId);
                s.stickers.order = s.stickers.order.filter(id => id !== packId);
            });
            changed({ packId, op: 'removed' });
        },
        exportStickerPack(packId) {
            const p = stickers.allPacks().find(x => x.id === packId);
            if (!p || p.id === 'pack-art') throw new LiveError('rejected', '找不到这个表情包');
            return { kind: 'blueprint-live-sticker-pack', version: 1, id: p.id, name: p.name, author: p.author ?? '', baseUrl: p.baseUrl ?? '', items: p.items.map(i => ({ ...i })) };
        },
        async importStickerPack(bundle) {
            if (bundle?.kind !== 'blueprint-live-sticker-pack') throw new LiveError('rejected', '不是蓝图 Live 的表情包文件');
            return this.installStickerPack(bundle);
        },
        /** 全局顺序与停用（packIds 为完整顺序；disabled 为全局停用的包）。 */
        async setStickerPackOrder(packIds, { disabled } = {}) {
            await store.mutateSettings(s => {
                s.stickers.order = [...new Set((packIds ?? []).map(String))];
                if (disabled !== undefined) s.stickers.disabledPackIds = [...new Set((disabled ?? []).map(String))];
            });
            changed({ op: 'order' });
        },
        /** 某个联系人启用哪些包（顺序即优先级）；传 null 恢复跟随全局。 */
        async setContactStickerPacks(contactId, packIds) {
            await store.mutatePhone(p => {
                const c = p.contacts[contactId];
                if (!c) throw new LiveError('unknown', `没有这个联系人：${contactId}`);
                c.stickerPackIds = packIds == null ? null : [...new Set(packIds.map(String))];
            });
            bus.emit('contact:changed', { contactId });
            changed({ contactId, op: 'contact' });
        },
    };
}
