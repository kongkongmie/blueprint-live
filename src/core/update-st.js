// 扩展自己的更新：公开仓库里的版本号一天看一次，用户点了才让酒馆去拉新版。总开关关着不看。
export const REPO = 'https://github.com/kongkongmie/blueprint-live';
const MANIFEST = 'https://raw.githubusercontent.com/kongkongmie/blueprint-live/main/manifest.json';
const NOTE = 'bp-live-latest', DAY = 86_400_000;

/** a 比 b 旧。认不出版本号就当不旧。 */
export function isOlder(a, b) {
    const [x, y] = [a, b].map(text => (/^(\d+)\.(\d+)\.(\d+)/.exec(text ?? '') ?? []).slice(1).map(Number));
    if (!x.length || !y.length) return false;
    const i = x.findIndex((n, k) => n !== y[k]);
    return i >= 0 && x[i] < y[i];
}

/** base：扩展入口的地址，用来认出装在哪个文件夹。 */
export function createUpdater({ win, ctx, version, base, now = () => Date.now() }) {
    const folder = decodeURIComponent(/\/third-party\/([^/]+)\//.exec(base ?? '')?.[1] ?? '');
    const box = () => { try { return win.localStorage ?? null; } catch { return null; } };
    const ask = (url, options) => (win.fetch ?? globalThis.fetch)(url, { signal: AbortSignal.timeout(options?.method ? 300_000 : 15_000), ...options });
    const post = (url, body) => ask(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...(ctx().getRequestHeaders?.() ?? {}) } });
    let note = null, told = '';
    try { note = JSON.parse(box()?.getItem(NOTE) ?? 'null'); } catch { /* 当没看过 */ }

    const newer = () => (isOlder(version, note?.latest) ? note.latest : null);
    return {
        state: () => ({ version, newer: newer() }),
        /** 有新版返回版本号。平时一天看一次，连不上不打扰；用户自己点的（force）才报错。 */
        async check({ force = false } = {}) {
            if (!force && Math.abs(now() - (note?.at ?? 0)) < DAY) return newer();
            const before = note;
            note = { at: now(), latest: note?.latest ?? '' }; // 先记下，同时打开几页也只问一次
            try {
                const res = await ask(MANIFEST, { cache: 'no-store' });
                if (!res.ok) throw new Error(String(res.status));
                note.latest = String((await res.json()).version ?? '');
                try { box()?.setItem(NOTE, JSON.stringify(note)); } catch { /* 记不住就下次再看 */ }
            } catch (cause) {
                if (force) { note = before; throw new Error('连不上 GitHub，没查到新版本', { cause }); }
            }
            return newer();
        },
        /** 同一个新版只提醒一次。 */
        tell() { const next = newer(); if (!next || told === next) return null; return told = next; },
        /** 拉新版。做完要刷新页面。 */
        async run() {
            if (!folder) throw new Error('认不出扩展装在哪里，请到酒馆的「扩展」里更新');
            const found = await (await ask('/api/extensions/discover')).json().catch(() => []);
            const type = found.find?.(item => item.name === 'third-party/' + folder)?.type;
            const where = { extensionName: folder, global: type === 'global' };
            const now = await post('/api/extensions/version', where);
            if (!now.ok || !(await now.json()).remoteUrl) throw new Error('这份是手动放进酒馆的，不能自动更新。在酒馆「扩展」里删掉它，再点「小手机」按钮重装，存档会留着');
            const res = await post('/api/extensions/update', where);
            if (res.status === 403) throw new Error('这是全体共用的扩展，要请管理员更新');
            if (!res.ok) throw new Error('没更新成，多半是连不上 GitHub。稍后再试，现在这版照常能用');
        },
    };
}
