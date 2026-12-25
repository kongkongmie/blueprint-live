const LIMIT = 12 * 1024 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true });
const PNG = [137, 80, 78, 71, 13, 10, 26, 10];

export async function parseWebCard(file) {
    if (!file || file.size > LIMIT) throw new Error('角色卡最大支持 12 MB');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let json;
    let image;
    if (PNG.every((byte, i) => byte === bytes[i])) {
        const view = new DataView(bytes.buffer);
        const entries = new Map();
        for (let offset = 8; offset + 12 <= bytes.length;) {
            const size = view.getUint32(offset);
            const end = offset + 8 + size;
            if (end + 4 > bytes.length) throw new Error('PNG 分片不完整');
            const type = decoder.decode(bytes.subarray(offset + 4, offset + 8));
            if (type === 'tEXt' && size <= 4 * 1024 * 1024) {
                const chunk = bytes.subarray(offset + 8, end);
                const split = chunk.indexOf(0);
                const key = split < 0 ? '' : decoder.decode(chunk.subarray(0, split));
                if (key === 'ccv3' || key === 'chara') entries.set(key, decoder.decode(chunk.subarray(split + 1)));
            }
            if (type === 'IEND') break;
            offset = end + 4;
        }
        const data = entries.get('ccv3') ?? entries.get('chara');
        if (!data) throw new Error('PNG 不含 V2 或 V3 角色卡');
        json = decoder.decode(Uint8Array.from(atob(data), ch => ch.charCodeAt(0)));
        image = new Blob([bytes], { type: 'image/png' });
    } else {
        if (bytes.length > 4 * 1024 * 1024) throw new Error('角色卡 JSON 最大支持 4 MB');
        json = decoder.decode(bytes);
    }
    const doc = JSON.parse(json, (key, value) => ['__proto__', 'constructor', 'prototype'].includes(key) ? undefined : value);
    return { data: normalizeCard(doc), image };
}

export function normalizeCard(doc) {
    const raw = doc?.data ?? doc;
    if (typeof raw?.name !== 'string' || !raw.name.trim() || raw.name.length > 160) throw new Error('角色卡缺少有效名称');
    const data = { name: raw.name.trim() };
    for (const key of ['description', 'personality', 'scenario', 'first_mes', 'mes_example', 'creator_notes']) {
        if (typeof raw[key] === 'string') data[key] = raw[key];
    }
    if (raw.character_book) {
        const entries = raw.character_book.entries;
        if (!Array.isArray(entries) || entries.length > 3000) throw new Error('世界书条目无效');
        data.character_book = { entries: entries.map(entry => {
            if (typeof entry?.content !== 'string' || !Array.isArray(entry.keys) || entry.keys.some(key => typeof key !== 'string')) throw new Error('世界书条目无效');
            return { keys: entry.keys, constant: entry.constant === true, selective: entry.selective === true,
                secondary_keys: Array.isArray(entry.secondary_keys) ? entry.secondary_keys.filter(key => typeof key === "string") : [], content: entry.content, enabled: entry.enabled !== false,
                insertion_order: Number.isFinite(entry.insertion_order) ? entry.insertion_order : 0 };
        }) };
    }
    return data;
}
