import { icon } from '../../parts.js';

export function soundField(audio, selected = audio?.get().kind) {
    if (!audio) return '';
    const choices = Object.entries(audio.sounds).map(([id, name]) =>
        `<label><input type="radio" name="sound" value="${id}" ${id === selected ? 'checked' : ''}><span>${name}</span></label>`);
    return `<fieldset class="lv-staypick" data-four><legend>放点什么</legend>${choices.join('')}</fieldset>`;
}

export function soundBar(el, audio) {
    const bar = el.querySelector('.lv-ambient');
    if (!audio || !bar) return () => {};
    const choices = Object.entries(audio.sounds).filter(([id]) => id !== 'off');
    bar.innerHTML = `<button type="button" class="lv-btn"></button>
        <select aria-label="背景声">${choices.map(([id,name]) => `<option value="${id}">${name}</option>`).join('')}</select>
        <input type="range" min="0" max="100" aria-label="背景声音量">`;
    const [button, select, slider] = bar.children;
    slider.value = audio.get().volume;
    slider.oninput = () => audio.volume(+slider.value);
    let last = '';
    function paint() {
        const { kind, playing } = audio.get();
        const label = playing ? '停声' : kind === 'off' ? '播放' : '已停，点一下继续';
        if (last === label + kind) return;
        last = label + kind;
        select.value = kind === 'off' ? 'rain' : kind;
        button.innerHTML = icon(playing ? 'pause' : 'play', 15) + label;
        button.setAttribute('aria-label', playing ? '暂停背景声' : label + '背景声');
    }
    button.onclick = () => { if (audio.get().playing) audio.stop(); else audio.play(select.value); paint(); };
    select.onchange = () => { audio.choose(select.value); paint(); };
    return paint;
}

// 取消上一句后，迟到的结束回调不能把新一句的背景音抬起来。
export function withDucking(speaker, audio) {
    if (!audio) return speaker;
    let token = 0;
    function release() { token++; audio.duck(false); }
    return {
        ...speaker,
        stop() { release(); speaker.stop(); },
        pick(uri) { release(); speaker.pick(uri); },
        async say(text) {
            if (!speaker.picked()) return false;
            const mine = ++token;
            audio.duck(true);
            try { return await speaker.say(text); }
            finally { if (mine === token) release(); }
        },
    };
}
