// 本地界面锁。密码只用于 WebCrypto 派生，手机数据和后台生命周期独立。
const ITERATIONS = 600_000;
const MINUTE = 60_000;
const PIN = /^\d{4,6}$/;
const toHex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
const fromHex = str => Uint8Array.from(str.match(/../g), n => parseInt(n, 16));
const natural = n => Number.isSafeInteger(n) && n >= 0 ? n : 0;

const storedCredential = c => c && typeof c.salt === 'string' && typeof c.hash === 'string'
    && /^[0-9a-f]{32}$/.test(c.salt) && /^[0-9a-f]{64}$/.test(c.hash)
    ? { salt: c.salt, hash: c.hash } : null;

export function normalizePrivacyLock(raw) {
    const credential = storedCredential(raw?.credential);
    const recovery = credential && storedCredential(raw?.recovery);
    return {
        credential,
        ...(recovery && { recovery }),
        idleMinutes: [1, 5, 15].includes(raw?.idleMinutes) ? raw.idleMinutes : 0,
        showNotificationContent: raw?.showNotificationContent === true,
        failures: natural(raw?.failures),
        retryAt: natural(raw?.retryAt),
    };
}

export function createPrivacyLock({ store, clock, bus, isEnabled, crypto = globalThis.crypto }) {
    const settings = () => store.getSettings().privacyLock;
    let unlockedHash = null;
    let epoch = 0;
    let lastActivity = 0;
    let idleTimer = null;
    let queued = Promise.resolve();

    function serial(fn) {
        const run = queued.then(fn);
        queued = run.catch(() => {});
        return run;
    }

    const isLocked = () => {
        const { credential, idleMinutes } = settings();
        return !!credential && (unlockedHash !== credential.hash
            || (idleMinutes > 0 && isEnabled() && clock.now() - lastActivity >= idleMinutes * MINUTE));
    };
    const status = () => {
        const { credential, recovery, idleMinutes, showNotificationContent, retryAt } = settings();
        return { hasPasscode: !!credential, hasRecovery: !!recovery, locked: isLocked(), idleMinutes, showNotificationContent,
            remainingMs: Math.max(0, retryAt - clock.now()) };
    };
    const emit = reason => bus.emit('privacy-lock:changed', { ...status(), reason });

    function stopIdle() {
        if (idleTimer !== null) clock.clearTimeout(idleTimer);
        idleTimer = null;
    }

    function lock() {
        const hadSession = unlockedHash !== null;
        epoch++;
        unlockedHash = null;
        stopIdle();
        if (hadSession && settings().credential) emit('locked');
    }

    function armIdle() {
        stopIdle();
        const minutes = settings().idleMinutes;
        if (!minutes || !unlockedHash || !isEnabled()) return;
        const left = lastActivity + minutes * MINUTE - clock.now();
        if (left <= 0) lock();
        else idleTimer = clock.setTimeout(armIdle, left);
    }

    function activity() {
        if (!unlockedHash) return;
        if (isLocked()) { lock(); return; }
        lastActivity = clock.now();
        if (idleTimer === null) armIdle();
    }

    async function derive(pin, salt) {
        if (!crypto?.subtle) throw new Error('当前页面无法使用 WebCrypto，请从安全地址（HTTPS 或 localhost）打开酒馆。');
        const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
        return new Uint8Array(await crypto.subtle.deriveBits(
            { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256,
        ));
    }

    async function makeSecret(secret) {
        if (!crypto?.getRandomValues) throw new Error('当前页面无法使用 WebCrypto。');
        const salt = crypto.getRandomValues(new Uint8Array(16));
        return { salt: toHex(salt), hash: toHex(await derive(secret, salt)) };
    }

    function makeCredential(pin) {
        if (typeof pin !== 'string' || !PIN.test(pin)) throw new Error('请输入 4–6 位数字密码。');
        return makeSecret(pin);
    }

    async function matches(secret, credential) {
        const actual = await derive(secret, fromHex(credential.salt));
        const expected = fromHex(credential.hash);
        let diff = 0;
        for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ actual[i];
        return diff === 0;
    }

    async function check(pin) {
        const { credential, failures } = settings();
        if (!credential) return { ok: false, code: 'missing' };
        if (status().remainingMs) return { ok: false, code: 'cooldown' };
        if (typeof pin !== 'string' || !PIN.test(pin)) return { ok: false, code: 'format' };
        if (await matches(pin, credential)) return { ok: true };
        const count = failures + 1;
        const cooldown = count % 5 === 0;
        await store.patchSettings({ privacyLock: { failures: count, retryAt: cooldown ? clock.now() + 30_000 * (count / 5) : 0 } });
        return { ok: false, code: cooldown ? 'cooldown' : 'wrong' };
    }

    async function saveCredential(credential, operationEpoch) {
        await store.patchSettings({ privacyLock: { credential, ...(credential ? {} : { recovery: null }), failures: 0, retryAt: 0 } });
        unlockedHash = credential && epoch === operationEpoch ? credential.hash : null;
        lastActivity = clock.now();
        armIdle();
        emit('credential');
    }

    return {
        status, isLocked, lock, activity,
        onChange: fn => bus.on('privacy-lock:changed', fn),
        close() {
            if (!settings().idleMinutes || isLocked()) lock();
            else epoch++;
        },
        async setPasscode(pin) {
            const operationEpoch = epoch;
            return serial(async () => {
                if (settings().credential) throw new Error('已有密码，请使用更改密码。');
                await saveCredential(await makeCredential(pin), operationEpoch);
            });
        },
        async changePasscode(oldPin, pin) {
            const operationEpoch = epoch;
            return serial(async () => {
                const result = await check(oldPin);
                if (!result.ok) return result;
                await saveCredential(await makeCredential(pin), operationEpoch);
                return result;
            });
        },
        clearPasscode: oldPin => serial(async () => {
            const result = await check(oldPin);
            if (result.ok) await saveCredential(null);
            return result;
        }),
        createRecoveryCode: pin => serial(async () => {
            const startedAt = epoch;
            if (isLocked()) return { ok: false, code: 'cancelled' };
            const result = await check(pin);
            if (!result.ok) return result;
            const code = toHex(crypto.getRandomValues(new Uint8Array(16)));
            const recovery = await makeSecret(code);
            if (epoch !== startedAt || isLocked()) return { ok: false, code: 'cancelled' };
            await store.patchSettings({ privacyLock: { recovery, failures: 0, retryAt: 0 } });
            emit('preferences');
            return { ok: true, code: code.match(/.{4}/g).join('-') };
        }),
        recoverPasscode: ({ code, confirmed } = {}) => serial(async () => {
            const recovery = settings().recovery;
            if (!isLocked() || !recovery || confirmed !== true) return { ok: false, code: 'cancelled' };
            if (status().remainingMs) return { ok: false, code: 'cooldown' };
            const secret = String(code ?? '').toLowerCase().replace(/[-\s]/g, '');
            if (!/^[0-9a-f]{32}$/.test(secret) || !await matches(secret, recovery)) return { ok: false, code: 'recovery-wrong' };
            await saveCredential(null);
            return { ok: true };
        }),
        // 仅酒馆扩展面板的确认按钮使用。
        resetForgottenPasscode: () => serial(async () => {
            if (settings().credential) await saveCredential(null);
        }),
        async unlock(pin) {
            const operationEpoch = epoch;
            return serial(async () => {
                if (operationEpoch !== epoch) return { ok: false, code: 'cancelled' };
                const result = await check(pin);
                if (!result.ok) return result;
                if (settings().failures) await store.patchSettings({ privacyLock: { failures: 0, retryAt: 0 } });
                if (operationEpoch !== epoch) return { ok: false, code: 'cancelled' };
                unlockedHash = settings().credential.hash;
                lastActivity = clock.now();
                armIdle();
                emit('unlocked');
                return result;
            });
        },
        updatePreferences: patch => serial(async () => {
            if (isLocked()) throw new Error('请先解锁手机。');
            const next = normalizePrivacyLock({ ...settings(), ...patch });
            await store.patchSettings({ privacyLock: { idleMinutes: next.idleMinutes, showNotificationContent: next.showNotificationContent } });
            activity();
            armIdle();
            emit('preferences');
        }),
    };
}
