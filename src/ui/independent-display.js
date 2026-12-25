export const HANDSET = { width: 394, height: 810 };
export const pipScale = (width, height) => Math.min(width / HANDSET.width, height / HANDSET.height);

export function supportsPictureInPicture(win) {
    return !!win?.isSecureContext && (!win.top || win.top === win)
        && typeof win.documentPictureInPicture?.requestWindow === 'function';
}

// 全屏标记只能放在 # 里：酒馆 index.html 带 <base href="/">，任何 ? 查询都会让背景面板的 jQuery UI 标签页
// 把页内锚点当成外部网址，经 AJAX 把整个酒馆页面塞进 #bg_tabs，重复的表单字段会写坏角色卡。
const hashParts = hash => String(hash ?? '').replace(/^#/, '').split('&').filter(Boolean);
export const isFullscreenPhone = hash => hashParts(hash).includes('bp-live=1');

export function phoneUrl(href, fullscreen) {
    const url = new URL(href);
    const parts = hashParts(url.hash).filter(part => !part.startsWith('bp-live='));
    if (fullscreen) {
        parts.push('bp-live=1');
        url.search = '';
    }
    url.hash = parts.join('&');
    return url.href;
}

export function enableSafeArea(doc) {
    const existing = doc.querySelector('meta[name="viewport"]');
    const meta = existing ?? doc.createElement('meta');
    const original = meta.getAttribute('content');
    const fields = (original ?? 'width=device-width, initial-scale=1').split(',')
        .map(field => field.trim()).filter(field => field && !/^viewport-fit\s*=/i.test(field));
    meta.name = 'viewport';
    meta.content = [...fields, 'viewport-fit=cover'].join(', ');
    if (!existing) doc.head.appendChild(meta);
    return () => {
        if (!existing) meta.remove();
        else if (original === null) meta.removeAttribute('content');
        else meta.setAttribute('content', original);
    };
}

export function createPictureInPicture({ win, canOpen, attach, detach, onError }) {
    let active = null;
    let pending = null;

    const onWindowClose = () => close(false);
    const onHostHide = () => close();

    function close(closeWindow = true) {
        pending = null;
        win.removeEventListener('pagehide', onHostHide);
        if (!active) return;
        const pip = active;
        active = null;
        pip.removeEventListener('pagehide', onWindowClose);
        try { detach(); }
        finally { if (closeWindow && !pip.closed) pip.close(); }
    }

    async function open() {
        if (active) { active.focus(); return; }
        if (pending || !canOpen() || !supportsPictureInPicture(win)) return;
        const request = {};
        pending = request;
        win.addEventListener('pagehide', onHostHide);
        try {
            const pip = await win.documentPictureInPicture.requestWindow({ ...HANDSET, preferInitialWindowPlacement: true });
            if (pending !== request || !canOpen()) { pip.close(); return; }
            active = pip;
            pip.addEventListener('pagehide', onWindowClose);
            attach(pip);
        } catch (error) {
            if (pending === request) {
                close();
                onError(error);
            }
        } finally {
            if (pending === request) {
                pending = null;
                if (!active) win.removeEventListener('pagehide', onHostHide);
            }
        }
    }

    return { open, close, get active() { return active; } };
}
