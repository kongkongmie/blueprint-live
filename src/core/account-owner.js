export function createAccountOwner({ lookup, now = Date.now, ttl = 1000, allowSwitch = false }) {
    let account, pending, cachedAt = -Infinity;
    return async function checkOwner({ fresh = false } = {}) {
        if (pending) return pending;
        if (!fresh && now() - cachedAt < ttl) return account;
        cachedAt = -Infinity;
        pending = (async () => {
            const res = await lookup();
            const user = res.ok ? await res.json() : null;
            const next = res.status === 404 && (allowSwitch || account === undefined || account === null) ? null : user?.handle;
            if (next !== null && (typeof next !== 'string' || !next)) throw new Error('暂时无法确认酒馆账号');
            if (!allowSwitch && account !== undefined && account !== next) {
                throw Object.assign(new Error('酒馆账号已切换'), { code: 'SAVE_OWNER' });
            }
            account = next;
            cachedAt = now();
            return account;
        })();
        try { return await pending; } finally { pending = null; }
    };
}
