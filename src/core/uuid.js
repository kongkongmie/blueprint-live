// 手机用局域网 http 打开酒馆时，浏览器不给 crypto.randomUUID，只剩 getRandomValues。要编号一律走这里。
export function newId(source = globalThis.crypto) {
    if (typeof source?.randomUUID === 'function') return source.randomUUID();
    const bytes = source?.getRandomValues ? source.getRandomValues(new Uint8Array(16)) : Uint8Array.from({ length: 16 }, () => Math.random() * 256);
    bytes[6] = bytes[6] & 15 | 64;
    bytes[8] = bytes[8] & 63 | 128;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
