import { texture } from './texture.js';

const key = 'bp-live-ambient';
const sounds = { off: '不放', rain: '雨声', sea: '海浪', white: '白噪音' };

export function createAmbient(active, win = globalThis) {
    const Audio = win.AudioContext ?? win.webkitAudioContext;
    let kind = 'off', volume = 24, current, ducked = false;
    const tails = new Set();
    try {
        const saved = JSON.parse(win.localStorage?.getItem(key));
        if (saved && Object.hasOwn(sounds, saved.kind)) kind = saved.kind;
        if (Number.isFinite(saved?.volume)) volume = Math.max(0, Math.min(100, saved.volume));
    } catch { /* 隐私模式 */ }
    function save() {
        try { win.localStorage?.setItem(key, JSON.stringify({ kind, volume })); } catch { /* 只记本次 */ }
    }
    function dispose(track) {
        if (!track || track.closed) return;
        track.closed = true;
        tails.delete(track);
        if (current === track) current = null;
        track.ctx.onstatechange = null;
        for (const source of track.sources) {
            source.onended = null;
            try { source.stop(); } catch { /* 尚未开始 */ }
            source.disconnect();
        }
        track.bus?.disconnect();
        track.ctx.close()?.catch(() => {});
        if (!current && !tails.size) win.document?.removeEventListener('visibilitychange', visible);
    }
    function stop(seconds = .4) {
        const track = current;
        current = null;
        if (!track) return;
        const { ctx, bus, sources } = track;
        if (!bus || ctx.state !== 'running') return dispose(track);
        tails.add(track);
        const end = ctx.currentTime + seconds;
        bus.gain.setTargetAtTime(0, ctx.currentTime, seconds / 7);
        sources[0].onended = () => dispose(track);
        for (const source of sources) source.stop(end);
    }
    function reset() {
        dispose(current);
        for (const track of tails) dispose(track);
        ducked = false;
    }
    function visible() {
        if (win.document.hidden || !current?.bus) return;
        if (!active()) return reset();
        if (current.ctx.state !== 'running') wake(current);
    }
    function wake(track) {
        try { track.ctx.resume()?.catch(() => dispose(track)); } catch { dispose(track); }
    }
    function prepare(choice) {
        stop();
        if (Object.hasOwn(sounds, choice)) { kind = choice; save(); }
        if (!Audio || kind === 'off') return;
        try {
            const ctx = new Audio(), track = current = { ctx, sources: [] };
            ctx.onstatechange = () => {
                if (ctx.state === 'closed' || (tails.has(track) && ctx.state !== 'running')) dispose(track);
            };
            win.document?.addEventListener('visibilitychange', visible);
            if (ctx.state !== 'running') wake(track);
        } catch { dispose(current); }
    }
    function level(time) {
        if (current?.bus) current.bus.gain.setTargetAtTime(volume / 100 * (ducked ? .16 : 1), current.ctx.currentTime, time);
    }
    function begin() {
        if (!current || current.bus || !active()) return;
        const { ctx, sources } = current;
        try {
            const bus = current.bus = ctx.createGain();
            bus.gain.value = 0;
            bus.connect(ctx.destination);
            for (const layer of [0, 1]) {
                const source = ctx.createBufferSource();
                sources.push(source);
                source.buffer = texture(ctx, kind, layer);
                source.loop = true;
                source.connect(bus);
                source.start();
            }
            level(.55);
        } catch { dispose(current); }
    }
    return {
        prepare, begin, reset,
        finish(full) { stop(full ? 3 : .45); ducked = false; },
        api: {
            sounds: Object.freeze(sounds),
            get: () => ({ kind, volume, playing: !!current?.bus && current.ctx.state === 'running' }),
            choose(choice) {
                if (!Object.hasOwn(sounds, choice) || !active()) return;
                if (current?.ctx.state === 'running') { prepare(choice); begin(); }
                else { stop(); kind = choice; save(); }
            },
            play(choice) {
                if (!active()) return;
                prepare(choice ?? (kind === 'off' ? 'rain' : kind));
                begin();
            },
            stop: () => stop(),
            volume(n) { if (Number.isFinite(n)) { volume = Math.max(0, Math.min(100,n)); save(); level(.04); } },
            duck(on) { ducked = on; level(on ? .045 : .45); },
        },
    };
}
