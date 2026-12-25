// 把电话里、一起待着时的话念出来：只用浏览器自带的声音，不花额度，默认关。选哪个声音记在这台设备上。
const KEY = 'bp-live-call-voice';
const store = win => { try { return win.localStorage; } catch { return null; } };

/** key：选了哪个声音记在哪一格，电话和一起待着各记各的。 */
export function createSpeaker(win, key = KEY) {
    const synth = win?.speechSynthesis, Utterance = win?.SpeechSynthesisUtterance;
    const supported = !!synth && !!Utterance;
    // 中文声音在前；本机的排在需要联网的前面。
    const voices = () => (supported ? [...synth.getVoices()] : []).filter(v => /^zh|^cmn|^yue/i.test(v.lang))
        .sort((a, b) => Number(b.localService) - Number(a.localService));
    const picked = () => store(win)?.getItem(key) ?? '';
    const stop = () => { if (supported) synth.cancel(); };
    return {
        supported, voices, picked, stop,
        pick(uri) { stop(); try { store(win)?.[uri ? 'setItem' : 'removeItem'](key, uri); } catch { /* 存不了就只管这一次 */ } },
        /** 念一句，念完或念不了都会 resolve。没选声音时立刻返回 false。 */
        say(text, uri = picked()) {
            const voice = voices().find(v => v.voiceURI === uri);
            if (!voice) return Promise.resolve(false);
            return new Promise(done => {
                const u = new Utterance(text);
                Object.assign(u, { voice, lang: voice.lang });
                // 有的浏览器念完不发结束事件，按字数兜底，免得字幕卡住。
                const timer = win.setTimeout(() => done(true), 2500 + text.length * 420);
                u.onend = u.onerror = () => { win.clearTimeout(timer); done(true); };
                synth.speak(u);
            });
        },
    };
}
