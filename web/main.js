import { mountNotebook } from './notebook.js';
import { createWebHost } from '../src/core/host-web.js';
import { createWebLines } from '../src/transport/web-lines.js';
import { createLive } from '../src/core/live.js';
import { createShell } from '../src/ui/shell.js';
import { registerBuiltinApps } from '../src/apps/builtin.js';
import { registerPacks } from '../packs/index.js';

performance.setResourceTimingBufferSize(1500);
const status = document.querySelector('#status');
const report = message => { status.textContent = message; };
const run = async action => {
    try { await action(); } catch (error) { report(error.message); }
};

await run(async () => {
    const host = await createWebHost({ onError: report });
    host.lines = await createWebLines(host);
    const live = createLive({ host });
    const { api } = live;
    api.on('storage:error', () => report('保存失败，旧存档仍可读'));
    const query = new URLSearchParams(location.search);
    if (!query.has('screen')) query.set('screen', 'lives');
    registerBuiltinApps(api.registerApp);
    registerPacks(api);
    const shell = createShell({ live, doc: document, win: window, baseUrl: new URL('../index.js', import.meta.url).href, query });
    window.BlueprintLive = { api, live, shell };
    await live.start();
    let dispose;
    const mount = enabled => {
        dispose?.();
        document.querySelector('#enable').hidden = enabled || host.storage.readOnly;
        if (enabled) {
            const root = shell.mount({ expanded: true, readonly: host.storage.readOnly });
            dispose = mountNotebook(root, api, shell, status);
        } else {
            document.querySelector('#standby').append(status);
            shell.unmount();
        }
    };
    mount(live.kernel.isEnabled());
    api.on('enabled:changed', ({ enabled }) => mount(enabled));
    const flush = () => void live.store.flush().catch(() => report('离开前保存失败'));
    addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
    document.querySelector('#enable').onclick = () => run(() => api.setEnabled(!live.kernel.isEnabled()));
    navigator.serviceWorker?.register('./sw.js').then(async () => {
        const { active } = await navigator.serviceWorker.ready;
        active?.postMessage({ staticAssets: performance.getEntriesByType('resource').map(item => item.name) });
    }).catch(() => {});
});
