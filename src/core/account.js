// 蓝图编号：每位用户第一次用时在本机随机得到九位数字，没有服务器登记。
// 000001 只给创造者 KKM：填对钥匙才认，源码里只有钥匙的指纹。编号和钥匙都不进日志；钥匙也不进整机备份。
import { LiveError } from './errors.js';

const OWNER_ID = '000001';
const OWNER_PRINT = '3f8569b5a0a268e14e50b9955e7fcdd48476504f6fcaeb79d04fbd9730445886';
const VALID_ID = /^[1-9]\d{8}$/;

/** 局域网 http 打开酒馆时没有 crypto.subtle，所以自己算 SHA-256。收文字或 Uint8Array。 */
export function sha256(text) {
    const rotate = (x, n) => (x >>> n) | (x << (32 - n));
    const bytes = Array.from(typeof text === 'string' ? new TextEncoder().encode(text) : text);
    const bits = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    for (let i = 7; i >= 0; i--) bytes.push(Math.floor(bits / 2 ** (i * 8)) & 255);
    const K = [], H = [];
    for (let n = 2; K.length < 64; n++) {
        let prime = true;
        for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
        if (!prime) continue;
        const fraction = root => ((root - Math.floor(root)) * 2 ** 32) | 0;
        if (H.length < 8) H.push(fraction(Math.sqrt(n)));
        K.push(fraction(Math.cbrt(n)));
    }
    for (let at = 0; at < bytes.length; at += 64) {
        const w = Array.from({ length: 16 }, (_, i) => (bytes[at + i * 4] << 24) | (bytes[at + i * 4 + 1] << 16) | (bytes[at + i * 4 + 2] << 8) | bytes[at + i * 4 + 3]);
        let [a, b, c, d, e, f, g, h] = H;
        for (let i = 0; i < 64; i++) {
            if (i >= 16) {
                const x = w[i - 15], y = w[i - 2];
                w[i] = (w[i - 16] + (rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3)) + w[i - 7] + (rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10))) | 0;
            }
            const t1 = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
            const t2 = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
            [h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) | 0, c, b, a, (t1 + t2) | 0];
        }
        [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) | 0; });
    }
    return H.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

const clean = key => String(key ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const opens = key => !!key && sha256('blueprint-live-owner:' + clean(key)) === OWNER_PRINT;

function randomId(crypto) {
    const n = crypto?.getRandomValues ? crypto.getRandomValues(new Uint32Array(1))[0] : Math.floor(Math.random() * 2 ** 32);
    return String(100_000_000 + n % 900_000_000);
}

/** 有浏览器原生的就用原生的，没有再自己算。 */
export async function digestHex(bytes, crypto) {
    if (!crypto?.subtle) return sha256(bytes);
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
}

export function createAccount({ store, kernel, bus, crypto, check = opens }) {
    let checked = [];
    const isOwner = key => {
        if (!key) return false;
        if (checked[0] !== key) checked = [key, check(key)];
        return checked[1];
    };
    const get = () => {
        const { id = '', key = '' } = store.getSettings().account ?? {};
        const owner = isOwner(key);
        return { id: owner ? OWNER_ID : VALID_ID.test(id) ? id : '', owner };
    };
    async function ensure() {
        if (!VALID_ID.test(store.getSettings().account?.id ?? '')) {
            await store.mutateSettings(s => {
                if (!VALID_ID.test(s.account?.id ?? '')) s.account = { ...s.account, id: randomId(crypto) };
            });
        }
        return get();
    }
    return {
        get,
        ensure,
        api: {
            get,
            /** 还没有编号就现领一个。 */
            async ensure() { kernel.guard(); return ensure(); },
            /** 填创造者钥匙。留空 = 收回，换回自己的随机编号。 */
            async claim(rawKey) {
                kernel.guard();
                const key = clean(rawKey);
                if (key && !check(key)) throw new LiveError('rejected', '这把钥匙对不上');
                await ensure();
                await store.mutateSettings(s => { if (key) s.account.key = key; else delete s.account.key; });
                bus.emit('brain:changed', { account: true });
                return get();
            },
        },
    };
}
