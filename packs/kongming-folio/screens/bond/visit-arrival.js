import { shownName } from '../../../../src/apps/kit.js';
import { esc, portrait } from '../../parts.js';

export async function showVisitArrival(ctx, { contactId, place, encounter }, signal) {
    const c = ctx.data.getContact(contactId);
    const screen = document.querySelector('#bp-live-root .lv-screen');
    if (!screen || !c) return;
    const panel = document.createElement('section');
    panel.className = 'lv-bond-arrival';
    panel.setAttribute('role', encounter ? 'dialog' : 'status');
    if (encounter) panel.setAttribute('aria-label', '偶遇');
    panel.innerHTML = portrait(c, '', ctx.data.getContactAvatar?.(contactId))
        + `<strong>${encounter ? '偶遇 ' + esc(shownName(c)) : esc(shownName(c)) + '来找你了'}</strong><span>${esc(place)}</span>`;
    if (encounter) {
        panel.insertAdjacentHTML('beforeend', '<button type="button" class="lv-primary">走过去</button><button type="button" class="lv-paperbtn">装作没看见</button>');
        screen.append(panel);
        return new Promise(resolve => {
            const finish = result => {
                signal?.removeEventListener('abort', abort);
                panel.remove();
                resolve(result);
            };
            const abort = () => finish();
            signal?.addEventListener('abort', abort, { once: true });
            const [meet, leave] = panel.querySelectorAll('button');
            meet.onclick = () => finish('meet');
            leave.onclick = () => finish('gone');
            if (signal?.aborted) abort();
        });
    }
    screen.append(panel);
    let finish;
    const cancelled = new Promise(resolve => { finish = resolve; });
    const abort = () => { panel.remove(); finish(); };
    signal?.addEventListener('abort', abort, { once: true });
    try {
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches && panel.animate) {
            const animation = panel.animate([{ opacity: 0 }, { opacity: 1, offset: .16 }, { opacity: 1, offset: .86 }, { opacity: 0 }],
                { duration: 1650 });
            await Promise.race([animation.finished.catch(() => {}), cancelled]);
            animation.cancel();
        } else {
            let timer;
            await Promise.race([new Promise(resolve => { timer = setTimeout(resolve, 1500); }), cancelled]);
            clearTimeout(timer);
        }
    } finally {
        signal?.removeEventListener('abort', abort);
        panel.remove();
    }
}
