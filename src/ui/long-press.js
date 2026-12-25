// 长按或右键呼出菜单，不认识任何长相。
// target(event) 给出按住的是谁（返回空就不管），ready(key) 有没有菜单可开，open(key) 打开；返回解绑函数。
const HOLD_MS = 500, SLOP = 8;

export function onLongPress(el, { target, ready, open }) {
    const doc = el.ownerDocument, win = doc?.defaultView;
    let press = null, landed = null;
    const cancel = () => { press = null; };
    const forget = () => { landed = null; };
    const far = (e, from) => Math.hypot(e.clientX - from.x, e.clientY - from.y) > SLOP;
    const events = {
        contextmenu: e => {
            const key = target(e);
            if (key && (press || open(key))) e.preventDefault();
        },
        pointerdown: e => {
            const key = target(e);
            if (!key || e.pointerType === 'mouse' || !e.isPrimary || e.button !== 0 || !win) return;
            press = { key, x: e.clientX, y: e.clientY, at: e.timeStamp };
        },
        pointermove: e => { if (press && far(e, press)) cancel(); },
        pointerup: e => {
            const held = press;
            cancel();
            if (!held || e.timeStamp - held.at < HOLD_MS || !ready(held.key)) return;
            // 抬手合成的 click 可能落在新出现的遮罩上，直到下一次真正按下前拦截它。
            landed = { x: e.clientX, y: e.clientY };
            open(held.key);
        },
        pointercancel: cancel, pointerleave: cancel,
    };
    const swallow = e => {
        const point = landed;
        forget();
        if (point && !far(e, point)) {
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    };
    for (const [type, fn] of Object.entries(events)) el.addEventListener?.(type, fn, true);
    doc?.addEventListener('pointerdown', forget, true);
    doc?.addEventListener('click', swallow, true);
    return () => {
        cancel();
        doc?.removeEventListener('pointerdown', forget, true);
        doc?.removeEventListener('click', swallow, true);
        for (const [type, fn] of Object.entries(events)) el.removeEventListener?.(type, fn, true);
    };
}
