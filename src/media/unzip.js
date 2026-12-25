// 只为 NovelAI 的返回写的小解压：取压缩包里的第一个文件。用中央目录里的长度，不信本地头。
const fail = () => { throw new Error('压缩包读不出来'); };

export async function unzipFirst(bytes, maxBytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    const floor = Math.max(0, end - 65535);
    while (end >= floor && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < floor || end < 0) fail();
    const at = view.getUint32(end + 16, true);
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) fail();
    const method = view.getUint16(at + 10, true), packed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true), head = view.getUint32(at + 42, true);
    if (size > maxBytes || head + 30 > bytes.length || view.getUint32(head, true) !== 0x04034b50) fail();
    const start = head + 30 + view.getUint16(head + 26, true) + view.getUint16(head + 28, true);
    if (start + packed > bytes.length) fail();
    const body = bytes.subarray(start, start + packed);
    if (method === 0) return body.slice();
    if (method !== 8) fail();
    const reader = new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const out = new Uint8Array(size);
    let used = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (used + value.length > size) { await reader.cancel(); fail(); }
        out.set(value, used);
        used += value.length;
    }
    return used === size ? out : fail();
}
