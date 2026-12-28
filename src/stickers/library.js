// 表情包库：多包（版式包自带的画 / 内置果实包 / 用户自装包）、按联系人启用与排序、同名解析、按分类均衡抽样。
// 表情的稳定身份是 stickerId = 「包id/名字」；消息生成时就定死 stickerId，之后调包顺序或开「同名随机换图」都不会让旧记录变图。
import { joinPackSrc } from '../media/sanitize.js';
import { GUOSHI_PACK } from './packs/guoshi.js';
import { TUZIBING_PACK } from './packs/tuzibing.js';

export const PACK_ART_ID = 'pack-art'; // 版式包用 registerSticker 注册的手绘表情（无图片地址，由版式包自己画）
export const BUILTIN_PACKS = [GUOSHI_PACK, TUZIBING_PACK];
export const isBuiltinPackId = id => id === PACK_ART_ID || BUILTIN_PACKS.some(pack => pack.id === id);
const SEP = '/';

export const stickerIdOf = (packId, name) => `${packId}${SEP}${name}`;
export function splitStickerId(id) {
    const s = String(id ?? '');
    const i = s.indexOf(SEP);
    return i > 0 ? { packId: s.slice(0, i), name: s.slice(i + 1) } : null;
}

/** 校验 / 清洗一个外来表情包（导入、自装）。 */
export function normalizePack(raw) {
    if (!raw || typeof raw !== 'object') throw new TypeError('表情包格式不对');
    const id = String(raw.id ?? '').trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw new TypeError('表情包 id 只能用字母数字 _ -（1–40 位）');
    const seen = new Set();
    const items = [];
    for (const it of Array.isArray(raw.items) ? raw.items : []) {
        const name = String(it?.name ?? '').trim().replace(/[[\]<>|｜/]/g, '');
        if (!name || seen.has(name)) continue;
        const file = String(it?.file ?? '').trim();
        if (!file) continue;
        seen.add(name);
        items.push({ name, file, category: String(it?.category ?? '').trim() || '其他', ...(it?.nsfw ? { nsfw: true } : {}) });
    }
    if (!items.length) throw new TypeError('表情包里没有可用的表情');
    return {
        id, name: String(raw.name ?? id).trim() || id, author: String(raw.author ?? '').trim(),
        baseUrl: String(raw.baseUrl ?? '').trim(), items,
    };
}

function shuffle(arr, rng) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
}

export function createStickerLibrary({ registry, getSettings, rng = Math.random }) {
    const conf = () => getSettings().stickers ?? {};

    function allPacks() {
        const artNames = registry.listStickers();
        const art = { id: PACK_ART_ID, name: '手绘表情', builtin: true, items: artNames.map(n => ({ name: n, file: '', category: '手绘' })) };
        const user = (conf().userPacks ?? []).flatMap(p => {
            try {
                const pack = normalizePack(p);
                return isBuiltinPackId(pack.id) ? [] : [pack];
            } catch { return []; }
        });
        const byId = new Map([art, ...BUILTIN_PACKS, ...user].map(p => [p.id, p]));
        const order = [...(conf().order ?? [])].filter(id => byId.has(id));
        // 没排过序的：用户自装包在前（「我的优先」），然后手绘、果实
        for (const p of user) if (!order.includes(p.id)) order.unshift(p.id);
        for (const id of byId.keys()) if (!order.includes(id)) order.push(id);
        return order.map(id => byId.get(id));
    }

    function enabledPacks(contact = null) {
        const packs = allPacks();
        const ids = Array.isArray(contact?.stickerPackIds) ? contact.stickerPackIds : null; // null = 跟随全局
        const list = ids ? ids.map(id => packs.find(p => p.id === id)).filter(Boolean) : packs;
        const disabled = new Set(conf().disabledPackIds ?? []);
        return ids ? list : list.filter(p => !disabled.has(p.id));
    }

    const usable = item => conf().includeNsfw !== false || (!item.nsfw && item.category !== 'NSFW');

    function view(pack, item) {
        return { stickerId: stickerIdOf(pack.id, item.name), packId: pack.id, name: item.name, category: item.category, src: pack.id === PACK_ART_ID ? '' : joinPackSrc(pack.baseUrl, item.file) };
    }

    function matches(name, contact) {
        const out = [];
        for (const p of enabledPacks(contact)) {
            const it = p.items.find(i => i.name === name && usable(i));
            if (it) out.push(view(p, it));
        }
        return out;
    }

    return {
        allPacks,
        enabledPacks,
        /** 名字 → 具体表情（按联系人启用包顺序取第一个；开了「同名随机换图」则在同名里随机）。 */
        resolve(name, contact = null) {
            const list = matches(String(name ?? '').trim().replace(/\.(gif|png|jpe?g|webp)$/i, ''), contact);
            if (!list.length) return null;
            return conf().sameNameRandom && list.length > 1 ? list[Math.floor(rng() * list.length)] : list[0];
        },
        /** stickerId → 具体表情（渲染历史消息用；包被删了返回 null，界面退回 [名]）。 */
        resolveId(stickerId) {
            const sp = splitStickerId(stickerId);
            if (!sp) return null;
            const p = allPacks().find(x => x.id === sp.packId);
            const it = p?.items.find(i => i.name === sp.name);
            return it ? view(p, it) : null;
        },
        sameNameRandom: () => !!conf().sameNameRandom,
        /** 用户发过的那张还能不能给 TA 用：删了的、关了 NSFW 的、整包停用的都不行。 */
        resolveSent(stickerId, contact = null) {
            const hit = this.resolveId(stickerId);
            const item = hit && allPacks().find(p => p.id === hit.packId).items.find(i => i.name === hit.name);
            const off = hit && (conf().disabledPackIds ?? []).includes(hit.packId) && !contact?.stickerPackIds?.includes(hit.packId);
            return item && usable(item) && !off ? hit : null;
        },
        knownNames(contact = null) {
            const names = new Set();
            for (const p of enabledPacks(contact)) for (const it of p.items) if (usable(it)) names.add(it.name);
            return names;
        },
        /** 给模型看的名字：按分类轮流抽，同名只出现一次；默认 20 个。 */
        sample(contact = null, size = Number(conf().sampleSize) || 20) {
            const byCat = new Map();
            const seen = new Set();
            for (const p of enabledPacks(contact)) {
                for (const it of p.items) {
                    if (!usable(it) || seen.has(it.name)) continue;
                    seen.add(it.name);
                    const key = `${p.id}:${it.category}`;
                    (byCat.get(key) ?? byCat.set(key, []).get(key)).push(it.name);
                }
            }
            const queues = shuffle([...byCat.values()].map(l => shuffle(l, rng)), rng);
            const out = [];
            while (out.length < size && queues.some(q => q.length)) {
                for (const q of queues) { if (q.length && out.length < size) out.push(q.shift()); }
            }
            return out;
        },
        listForContact(contact = null) {
            return enabledPacks(contact).map(p => ({
                id: p.id, name: p.name, author: p.author ?? '', builtin: !!p.builtin,
                items: p.items.filter(usable).map(it => view(p, it)),
            }));
        },
    };
}
