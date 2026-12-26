// 提示音什么时候响：TA 的新消息到了响一声，一阵里的几条只响一次。
// 浏览器要人点过页面才肯出声，所以先在第一下点按时把声音叫醒；叫不醒就算了，绝不补响。
// 走 Web Audio：iPhone 拨到静音时跟着静音，也不会打断别处在放的歌。
import { chimeSettings, strike, TONES } from './tones.js';

const BURST = 4000;    // 连着冒出来的几条算一阵
const HERE = .5;       // 正看着这个人的聊天时轻一半
const LATE = 800;      // 叫醒太慢就不响了
const SILENT_KINDS = ['call', 'stay']; // 通话和陪伴结束时留下的卡片，不是新消息

export function createChime({ api, store, win, route = () => ({}) }) {
    let audio = null, last = -Infinity, rest = null, off = [];
    const Audio = win.AudioContext ?? win.webkitAudioContext;
    const settings = () => chimeSettings(api.getSettings().chime);
    const quiet = () => { const s = settings(); return !api.isEnabled() || s.tone === 'off' || !s.volume; };

    function wake() {
        if (!Audio) return null;
        try { audio ??= new Audio(); } catch { return null; }
        if (audio.state !== 'running') audio.resume()?.catch?.(() => {});
        return audio;
    }
    /** 用完让声卡歇着，不然耗电，手机上还会一直占着声音。 */
    function doze(seconds) {
        win.clearTimeout(rest);
        rest = win.setTimeout(() => audio?.suspend?.()?.catch?.(() => {}), seconds * 1000 + 400);
    }
    const onTouch = () => { if (audio || quiet()) return; if (wake()) doze(0); };

    async function ring(tone, level) {
        const player = wake();
        if (!player || !Object.hasOwn(TONES, tone)) return false;
        win.clearTimeout(rest);
        if (player.state !== 'running') {
            await Promise.race([player.resume()?.catch?.(() => {}), new Promise(done => win.setTimeout(done, LATE))]);
            if (player !== audio || !api.isEnabled()) return false;
            if (player.state !== 'running') { doze(0); return false; }
        }
        doze(strike(player, player.destination, tone, player.currentTime + .02, level));
        return true;
    }

    function find(threadId, msgId) {
        const seen = api.getMessages(threadId).findLast(m => m.id === msgId);
        return seen ?? (threadId === 'brain' ? store?.scoped('brain').getPhoneState()?.threads?.brain?.hotMessages.findLast(m => m.id === msgId) : null);
    }
    function onMessage({ threadId, msgId } = {}) {
        if (!msgId || quiet()) return;
        const msg = find(threadId, msgId);
        if (!msg || msg.from === 'me' || msg.from === 'system' || SILENT_KINDS.includes(msg.kind)) return;
        // 陪着入睡时不吵人，电话里也不插一声
        const stay = api.stay?.get?.(), call = api.call?.get?.();
        if (stay?.phase === 'running' && stay.what === 'sleep' || call && call.phase !== 'ended') return;
        const now = Date.now(), first = now - last > BURST;
        last = now;
        if (!first) return;
        const { tone, volume } = settings(), at = route();
        void ring(tone, volume / 100 * (at.open && at.contact === threadId && !win.document?.hidden ? HERE : 1));
    }

    function stop() {
        win.clearTimeout(rest);
        rest = null;
        const was = audio;
        audio = null;
        was?.close?.()?.catch?.(() => {});
    }
    return {
        start() {
            if (off.length) return;
            const scope = api.scope(), types = ['pointerup', 'keydown'];
            scope.on('message:added', onMessage);
            scope.on('enabled:changed', ({ enabled }) => { if (!enabled) stop(); });
            for (const type of types) win.document?.addEventListener?.(type, onTouch, true);
            off = [() => scope.dispose(), () => { for (const type of types) win.document?.removeEventListener?.(type, onTouch, true); }];
        },
        stop() { for (const end of off.splice(0)) end(); stop(); },
        /** 版式包用：有哪些、现在选的哪个、试听、改。 */
        ui: {
            supported: !!Audio,
            list: () => Object.entries(TONES).map(([id, { name, note }]) => ({ id, name, note })),
            get: settings,
            nameOf: id => TONES[id]?.name ?? '不出声',
            preview: () => { const { tone, volume } = settings(); return quiet() ? Promise.resolve(false) : ring(tone, volume / 100); },
            set: patch => api.updateSettings({ chime: chimeSettings({ ...settings(), ...patch }) }),
        },
    };
}
