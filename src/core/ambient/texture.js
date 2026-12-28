// 两层独立声场。滤波先预热，接头用等功率叠化；各层长度互质到采样点附近。
export function texture(ctx, kind, layer) {
    const rate = ctx.sampleRate, size = Math.round(rate * (layer ? 17.391 : 13.127));
    const buffer = ctx.createBuffer(2, size, rate), overlap = Math.round(rate * .24);
    const random = Math.random, tau = Math.PI * 2;
    const wave = kind === 'sea', rain = kind === 'rain';
    const cutoff = wave ? (layer ? 2200 : 280) : (layer ? 5600 : 950);
    const alpha = 1 - Math.exp(-tau * cutoff / rate);
    const low = 1 - Math.exp(-tau * (wave ? 70 : 300) / rate);
    const phase = random() * tau;
    for (let ch = 0; ch < 2; ch++) {
        const out = buffer.getChannelData(ch), head = new Float32Array(overlap);
        let a = 0, b = 0, energy = 0;
        for (let i = -overlap; i < size + overlap; i++) {
            const x = random() * 2 - 1;
            a += alpha * (x - a);
            b += low * (a - b);
            if (i < 0) continue;
            const y = wave || rain ? a - b : x;
            if (i < overlap) head[i] = y;
            if (i < size) out[i] = y;
            else {
                const j = i - size, angle = j / overlap * tau / 4;
                out[j] = head[j] * Math.sin(angle) + y * Math.cos(angle);
            }
        }
        // 近处雨点落在不同表面，短促的共鸣混在远雨里。
        if (rain && layer) {
            for (let i = 0; i < size; i += Math.ceil(rate * (.002 + random() ** 2 * .052))) {
                const freq = 650 + random() ** 2 * 3400, amp = .14 + random() ** 4 * .85;
                const decay = .003 + random() * .009;
                for (let j = 0; j < rate * decay * 7; j++) {
                    const t = j / rate;
                    out[(i+j)%size] += amp * Math.sin(tau * freq * t) * Math.exp(-t / decay) * Math.min(1,t * 900);
                }
            }
        }
        for (let i = 0; i < size; i++) {
            const p = i / size * tau;
            const swell = Math.sin(p * (layer ? 3 : 2) + phase + .6 * Math.sin(p) + ch * .09);
            out[i] *= wave ? .24 + (.5 + .5 * swell) ** (layer ? 2 : 1) : 1 + (rain ? .15 : .045) * swell;
            energy += out[i] ** 2;
        }
        const weight = wave ? (layer ? .48 : .88) : rain ? (layer ? .57 : .82) : Math.SQRT1_2;
        const scale = weight * (wave ? .065 : rain ? .055 : .048) / Math.sqrt(energy / size);
        for (let i = 0; i < size; i++) out[i] *= scale;
    }
    return buffer;
}
