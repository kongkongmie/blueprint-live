import { esc } from '../../parts.js';

function enlarge(page, src) {
    const dialog = page.ownerDocument.createElement('dialog');
    dialog.className = 'lv-artzoom';
    dialog.innerHTML = `<button type="button" aria-label="关闭大图"><img alt="插图" src="${esc(src)}"></button>`;
    dialog.onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    page.append(dialog);
    dialog.showModal();
}

export function watchArt(context) {
    const { page, win, api, s, data, id, ui, card } = context;
    const nodes = page.querySelectorAll?.('[data-art]');
    if (!nodes?.length) return;
    const draw = data.draw;
    let ready = false, gone = false;
    const items = Array.from(nodes, node => {
        const floor = Number(node.dataset.floor);
        const x = s.segments.find(item => item.floor === floor);
        const part = x.parts[Number(node.dataset.art)];
        const { prompt, bodyIndex } = part;
        const key = { floor, sessionId: s.sessionId, swipeId: x.swipeId, prompt, bodyIndex };
        let last, busy = false;
        function update() {
            if (gone) return;
            const local = draw?.available && draw.of(prompt);
            const url = (!card && api.image?.(key)) || part.url || local?.src;
            const enabled = ready && local?.on;
            const waiting = busy || (local?.phase && local.phase !== 'failed');
            const label = waiting ? '正在画…' : enabled ? (local.phase === 'failed' ? '重新画' : '画出来') : '请先在设置里配置生图';
            if ((url || label) === last) return;
            last = url || label;
            node.innerHTML = url ? `<button type="button" aria-label="看大图"><img loading="lazy" src="${esc(url)}" alt="插图"></button>`
                : '<span>插图</span>' + (enabled && !waiting ? `<button type="button">${label}</button>` : `<small>${label}</small>`);
            const button = node.querySelector('button');
            if (button) button.onclick = async () => {
                if (url) return enlarge(page, url);
                if (busy) return;
                busy = true;
                update();
                try { await draw.make(prompt, { contactId: id, place: 'chat' }); }
                catch (err) { if (!gone) ui.toast(err.message || '没画成'); }
                finally { busy = false; update(); }
            };
        }
        return update;
    });
    const refresh = () => items.forEach(fn => fn());
    refresh();
    if (draw?.available && draw.settings().enabled) draw.key.status().then(key => {
        ready = key.device || key.tavern;
        refresh();
    }).catch(() => {});
    const timer = win.setInterval(refresh, 2000);
    return () => { gone = true; win.clearInterval(timer); };
}
