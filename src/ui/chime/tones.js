// 提示音的声音：全部现场合成，不带音频文件，不联网。加一种就在 TONES 加一行。
// 每个音是几条「频率倍数、音量、衰减秒数」叠起来的；hit 是敲上去那一下的沙沙声。
export const DEFAULT_TONE = 'off'; // 默认不出声，免得突然响吓到人；想听的自己选

const KALIMBA = [[1, 1, .55], [2.01, .16, .3], [5.42, .07, .07]];
const BELL = [[1, 1, 1.1], [2.76, .3, .55], [5.4, .1, .22]];
const WOOD = [[1, 1, .075], [2.42, .34, .04]];
const STRING = [[1, 1, .8], [2, .42, .5], [3, .2, .3], [4, .09, .18]];

/** notes：[第几秒, 频率, 音量]。gain 用来把几种声音拉到差不多响。 */
export const TONES = {
    ginkgo: { name: '银杏', note: '两声轻轻的拨片', gain: .42, partials: KALIMBA, hit: [2600, .05, .012], notes: [[0, 659.26, .8], [.12, 987.77, 1]] },
    drop: { name: '水滴', note: '一滴，很短', gain: .5, partials: [[1, 1, .16]], bend: [.52, .055], notes: [[0, 1180, 1]] },
    bell: { name: '风铃', note: '三声，尾音长一点', gain: .3, partials: BELL, notes: [[0, 1567.98, .8], [.09, 1318.51, .7], [.24, 1975.53, .6]] },
    wood: { name: '木鱼', note: '笃笃两下', gain: .75, partials: WOOD, hit: [1500, .3, .014], notes: [[0, 740, 1], [.13, 622, .75]] },
    string: { name: '拨弦', note: '低一些，不扎耳', gain: .4, partials: STRING, hit: [1800, .06, .015], notes: [[0, 293.66, 1], [.09, 440, .8]] },
    paper: { name: '翻页', note: '一声纸响，最轻', gain: .9, partials: [], hit: [3200, .8, .07], notes: [[0, 1, .6], [.1, 1, 1]] },
};

export const chimeSettings = raw => ({
    tone: Object.hasOwn(TONES, raw?.tone ?? '') ? raw.tone : DEFAULT_TONE,
    volume: Number.isFinite(raw?.volume) ? Math.min(100, Math.max(0, Math.round(raw.volume))) : 60,
});

function noise(audio, out, at, [center, level, seconds]) {
    const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * seconds * 6), audio.sampleRate), data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const source = audio.createBufferSource(), band = audio.createBiquadFilter(), gain = audio.createGain();
    source.buffer = buffer;
    band.type = 'bandpass';
    band.frequency.value = center;
    band.Q.value = .8;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + seconds * .3);
    gain.gain.setTargetAtTime(0, at + seconds * .3, seconds);
    source.connect(band).connect(gain).connect(out);
    source.start(at);
}

/** 从 at 起响一次，返回大约几秒后全静。level 0–1。 */
export function strike(audio, out, name, at, level) {
    const tone = TONES[name], master = audio.createGain();
    master.gain.value = tone.gain * level;
    master.connect(out);
    let end = at;
    for (const [offset, pitch, loud] of tone.notes) {
        const start = at + offset;
        if (tone.hit) { noise(audio, master, start, [tone.hit[0], tone.hit[1] * loud, tone.hit[2]]); end = Math.max(end, start + tone.hit[2] * 6); }
        for (const [ratio, part, decay] of tone.partials) {
            const wave = audio.createOscillator(), gain = audio.createGain(), stop = start + decay * 5;
            if (tone.bend) {
                wave.frequency.setValueAtTime(pitch * tone.bend[0], start);
                wave.frequency.exponentialRampToValueAtTime(pitch, start + tone.bend[1]);
            } else wave.frequency.value = pitch * ratio;
            gain.gain.setValueAtTime(0, start);
            gain.gain.linearRampToValueAtTime(part * loud, start + .004);
            gain.gain.setTargetAtTime(0, start + .004, decay / 2.3);
            wave.connect(gain).connect(master);
            wave.start(start);
            wave.stop(stop);
            end = Math.max(end, stop);
        }
    }
    return end - at;
}
