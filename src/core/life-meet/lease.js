import { newId } from '../uuid.js';
import { lifeMeetError } from './meet-shared.js';

const busy = () => lifeMeetError('WRITER_BUSY', '另一标签页正在用线下模式，请回到原标签页或稍后重试');

export async function acquireMeetLease(win, key, {
    now = Date.now, settle = 100, renew = 5000, active = 30000, hidden = 300000,
} = {}) {
    const id = newId();
    const box = win.localStorage;
    let timer, pending, suspended = false, closed = false, lost = false;
    const read = () => JSON.parse(box.getItem(key) ?? 'null');
    const write = () => box.setItem(key, JSON.stringify({
        id, until: now() + (win.document?.hidden ? hidden : active),
    }));
    const assert = () => {
        if (closed || suspended || pending || lost || read()?.id !== id) throw busy();
    };
    function drop() {
        if (read()?.id === id) box.removeItem(key);
    }
    function claim() {
        if (pending) return pending;
        const kept = read();
        if (kept?.id !== id && kept?.until > now()) return Promise.reject(busy());
        write();
        pending = new Promise(resolve => win.setTimeout(resolve, settle)).then(() => {
            if (suspended || closed || read()?.id !== id) throw busy();
            lost = false;
        }).finally(() => { pending = null; });
        return pending;
    }
    function refresh() {
        if (suspended || closed || pending || lost) return;
        const kept = read();
        if (kept?.id === id) write();
        else if (!kept || kept.until <= now()) void claim().catch(() => { lost = true; });
        else lost = true;
    }
    function hide() {
        suspended = true;
        drop();
    }
    function show(event) {
        if (!event.persisted || !suspended || closed) return;
        suspended = false;
        void claim().catch(() => { lost = true; });
    }
    function release() {
        closed = true;
        win.clearInterval(timer);
        win.removeEventListener('pagehide', hide);
        win.removeEventListener('pageshow', show);
        win.document?.removeEventListener('visibilitychange', refresh);
        drop();
    }
    await claim();
    win.addEventListener('pagehide', hide);
    win.addEventListener('pageshow', show);
    win.document?.addEventListener('visibilitychange', refresh);
    timer = win.setInterval(refresh, renew);
    return { assert, release };
}
