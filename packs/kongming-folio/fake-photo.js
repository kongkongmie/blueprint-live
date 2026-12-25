// 空明手札 · 没有真图时的底图（朋友圈 / 微博、查手机相册、聊天图片共用）。
// 像照片还没加载出来：一片失焦的颜色，色调跟着描述走，不画具体东西。纸条和截图例外，上面要印字。同一句话永远是同一张。
// 纯函数，本地 SVG，不发请求。照片里的颜色是「内容」，不走界面 token；日夜只整体压暗（pack.css）。

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** FNV-1a 32 位 → 伪随机序列（同一描述永远同一张）。 */
export function fakePhotoSeed(text) {
    let h = 0x811c9dc5;
    for (const ch of String(text ?? '')) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
}
function rng(seed) {
    let s = seed || 1;
    return () => {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export const FAKE_PHOTO_RATIOS = ['4 / 3', '1 / 1'];
const W = 320;

// 先认主体，再认环境；认不出就用室内的暖灰。
const SCENES = [
    ['night', /烟花|夜景/],
    ['person', /自拍|合照|合影|背影|侧脸|侧影|人像|证件照|对镜/],
    ['screen', /截图|截屏|屏幕|聊天记录|网页/],
    ['paper', /小票|票据|车票|电影票|门票|纸条|便签|便利贴|信纸|信封|一封信|手写|扫描|清单|单子|笔记|作业|试卷|明信片|草稿|稿纸|书页|手账|纸(?![箱盒袋杯巾船飞])/],
    ['pet', /猫|狗|犬|喵|汪/],
    ['cup', /咖啡|奶茶|拿铁|热可可|茶|酒杯|杯/],
    ['food', /饭|面条|拉面|汤|菜|粥|蛋糕|面包|早餐|晚餐|午餐|夜宵|火锅|烧烤|饺|甜品|水果|橘|苹果|盘|碗|锅|吃/],
    ['rain', /雨|玻璃窗|水珠|雾气/],
    ['plant', /花|玫瑰|樱|向日葵|银杏|枫|叶|树|草|绿植|盆栽|森林/],
    ['night', /夜|灯(?!塔)|霓虹|烟花|酒吧|星|月|街景|城市|车流|高架/],
    ['view', /海|江|湖|河|天空|云|日落|夕阳|晚霞|黄昏|傍晚|日出|朝霞|山|雪|沙滩|远处|窗外|路上/],
    ['person', /人|脸|手/],
];
export function photoScene(desc) {
    return SCENES.find(([, re]) => re.test(desc))?.[0] ?? 'room';
}

/** 描述里引号括起来的字，会真的印在纸上 / 屏幕上。 */
function written(desc) {
    return [...desc.matchAll(/[“"「『‘]([^”"」』’]{1,60})[”"」』’]/g)].flatMap(m => m[1].split(/\s*[/／\n、，,；;]\s*/))
        .map(s => s.trim()).filter(Boolean).slice(0, 6).map(s => (Array.from(s).length > 11 ? Array.from(s).slice(0, 10).join('') + '…' : s));
}

/** 各题材的色调：[色相, 饱和, 明度]。 */
function tones(scene, desc, { night, dusk, pick }) {
    const has = re => re.test(desc);
    const wood = [[28, 24, 44], [22, 28, 24]], dim = [[226, 26, 20], [250, 18, 13]];
    const lamp = [34, 62, 58], day = [42, 46, 84];
    switch (scene) {
        case 'pet': return { sky: night ? dim : [[36, 20, 76], [28, 20, 56]], light: night ? lamp : day, bits: [[30, 16, 64]],
            body: has(/黑/) ? [230, 8, 14] : has(/白/) ? [38, 18, 90] : has(/灰|蓝猫|英短/) ? [215, 8, 44] : has(/橘|橙|黄|柴|金/) ? [27, 58, 52] : [26, 24, 34] };
        case 'cup': return { sky: wood, light: day, bits: [[34, 16, 80]],
            body: has(/奶茶|拿铁|可可/) ? [28, 38, 58] : has(/咖啡/) ? [20, 42, 17] : has(/酒/) ? [350, 46, 28] : [34, 56, 46] };
        case 'food': return { sky: wood, light: day, bits: [[36, 18, 82], [14, 50, 42]],
            body: has(/菜|草|青/) ? [92, 32, 44] : has(/蛋糕|甜/) ? [28, 44, 80] : has(/橘|橙/) ? [28, 72, 54] : [30, 56, 52] };
        case 'rain': return night ? { sky: [[218, 24, 20], [228, 26, 11]], light: [212, 22, 34], bits: [lamp, [12, 48, 42], [200, 30, 38]] }
            : { sky: [[210, 14, 68], [214, 16, 42]], light: [204, 18, 82], bits: [[214, 14, 54], [200, 16, 62], [32, 30, 66]] };
        case 'plant': {
            const gold = has(/银杏|秋|枫|黄叶/), leaf = gold ? [40, 56, 46] : [108, 20, 34];
            const bloom = has(/玫瑰|红/) ? [350, 52, 48] : has(/樱|粉|桃/) ? [342, 46, 78] : has(/向日葵|黄|桂/) ? [44, 70, 58] : has(/紫|绣球|薰衣草/) ? [264, 30, 64] : [46, 22, 90];
            return { sky: gold ? [[42, 42, 72], [32, 42, 36]] : [[90, 18, 68], [120, 18, 26]], light: [54, 46, 84], bits: [leaf, leaf], body: has(/花|玫瑰|樱|向日葵/) ? bloom : leaf };
        }
        case 'night': return { sky: [[228, 34, 11], [244, 24, 20]], light: has(/月/) ? [46, 34, 72] : [232, 28, 26], bits: has(/烟花/) ? [[340, 54, 56], [40, 70, 62], [264, 40, 48]] : [lamp, [18, 56, 46], [206, 36, 42]] };
        case 'view': return { sky: night ? [[228, 40, 12], [236, 30, 26]] : dusk ? [[238, 24, 52], [344, 40, 68], [26, 70, 64]] : has(/雪/) ? [[212, 20, 76], [210, 18, 92]] : has(/海|江|湖|河/) ? [[204, 38, 78], [204, 42, 44]] : has(/山/) ? [[206, 32, 78], [150, 16, 38]] : [[212, 46, 60], [204, 40, 86]],
            light: night ? [226, 26, 38] : dusk ? [36, 88, 78] : [200, 30, 95], bits: dusk ? [[18, 62, 62], [268, 22, 46]] : [] };
        case 'person': return { sky: night ? [[232, 24, 18], [20, 26, 24]] : [[30, 26, 80], [24, 20, 58]], light: night ? lamp : day, bits: [pick([[215, 22, 42], [350, 24, 50], [160, 14, 40]]), [22, 22, 20]], body: [24, 40, 70] };
        default: return { sky: night ? dim : [[36, 16, 80], [28, 14, 54]], light: night ? lamp : day, bits: [pick([[34, 22, 66], [205, 14, 62], [96, 12, 58]]), [26, 18, 42]] };
    }
}

function painter(desc, H, id) {
    const r = rng(fakePhotoSeed(desc));
    for (let i = 0; i < 4; i++) r();
    const between = (a, b) => Math.round((a + r() * (b - a)) * 10) / 10;
    const pick = list => list[Math.floor(r() * list.length)];
    let defs = '', n = 0;
    const hsl = (h, s, l, a = 1) => `hsl(${Math.round((h + 360) % 360)} ${Math.round(s)}% ${Math.round(l)}%${a < 1 ? ` / ${a}` : ''})`;
    const grad = (stops, radial = false, attrs = 'x1="0" y1="0" x2="0" y2="1"') => {
        const key = `${id}${n++}`, tag = radial ? 'radialGradient' : 'linearGradient';
        defs += `<${tag} id="${key}" ${radial ? (attrs.startsWith('r=') ? attrs : '') : attrs}>${stops.map((c, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="${c}"/>`).join('')}</${tag}>`;
        return `url(#${key})`;
    };
    const full = fill => `<rect width="${W}" height="${H}" fill="${fill}"/>`;
    const dot = (x, y, a, fill, b = a, extra = '') => `<ellipse cx="${x}" cy="${y}" rx="${a}" ry="${b}" fill="${fill}" ${extra}/>`;
    const path = (d, fill, extra = '') => `<path d="${d}" fill="${fill}" ${extra}/>`;
    const soft = (level, html) => `<g filter="url(#${id}b${level})">${html}</g>`;
    const glow = (x, y, a, color, b = a) => dot(x, y, a, grad([color, color.replace(/ \/ [^)]+|\)$/, m => (m === ')' ? ' / 0)' : ' / 0'))], true), b);
    const dusk = /日落|夕|晚霞|黄昏|傍晚|日出|朝霞/.test(desc), night = /夜|凌晨|星|月光/.test(desc);

    const table = () => {
        const h = between(20, 32), l = between(20, 34);
        return full(grad([hsl(h, 34, l + 10), hsl(h - 4, 36, l - 8)], false, 'x1="1" y1="0" x2="0" y2="1"'))
            + soft(1, Array.from({ length: 9 }, (_, i) => path(`M-10 ${i * H / 8 + between(-8, 8)}q90 ${between(-9, 9)} 170 0t180 ${between(-6, 6)}`, 'none', `stroke="${hsl(h, 38, l - 11, .5)}" stroke-width="${between(1, 4)}"`)).join(''))
            + glow(W * .86, H * .06, 210, hsl(38, 90, 82, .42));
    };
    const scenes = {
        paper() {
            const receipt = /小票|票|单/.test(desc), words = written(desc);
            const w = receipt ? 128 : 172, x = -w / 2, top = -H * .4, h = H * (receipt ? 1.05 : .84), tilt = between(4, 11) * pick([-1, 1]);
            const edge = receipt ? Array.from({ length: 16 }, (_, i) => `l${w / 32} ${-4}l${w / 32} 4`).join('') : `h${w}`;
            const curl = 30;
            const sheet = `M${x} ${top}${edge}V${top + h - curl}q-4 ${curl * .7} ${-curl} ${curl}H${x}Z`;
            const ink = hsl(222, 16, 28, .86), faint = hsl(222, 10, 40, .32);
            const rule = (y, len, k = 3) => `<rect x="${x + 16}" y="${y}" width="${len}" height="${k}" rx="1.5" fill="${faint}"/>`;
            let y = top + 34, text = '';
            if (receipt) { text += rule(y - 8, w - 62, 5) + rule(y + 5, w - 84); y += 32; }
            if (words.length) {
                const size = receipt ? 14 : 16;
                text += words.map((s, i) => `<text x="${x + 16}" y="${y + i * 24 + 6}" font-size="${size}" font-family="${receipt ? 'Consolas,SimSun,monospace' : 'KaiTi,STKaiti,serif'}" fill="${ink}">${esc(s)}</text>`).join('');
                y += words.length * 24 + 12;
            }
            for (; y < top + h - 34; y += 17) text += rule(y, between(w * .36, w - 34));
            const paper = grad([hsl(44, 34, 95), hsl(40, 26, 83)], false, 'x1="0" y1="0" x2="1" y2="1"');
            return table() + `<g transform="translate(${W / 2 + between(-14, 14)} ${H * .53}) rotate(${tilt})">`
                + soft(3, `<path d="${sheet}" transform="translate(7 11)" fill="hsl(20 40% 5% / .55)"/>`) + path(sheet, paper)
                + soft(1, path(`M${x + w * .55} ${top}h9l${-w * .08} ${h}h-9Z`, hsl(40, 30, 70, .22))) + text
                + path(`M${x + w} ${top + h - curl}q-4 ${curl * .7} ${-curl} ${curl}q10 -11 5 ${-curl * .8}q12 5 25 ${-curl * .2}Z`, grad([hsl(42, 24, 98), hsl(36, 20, 68)], false, 'x1="0" y1="0" x2="1" y2="1"')) + '</g>';
        },
        screen() {
            const h = between(195, 235), words = written(desc);
            let y = 58, rows = '';
            for (let i = 0; y < H - 30; i++) {
                const mine = i % 3 === 1, text = words[i], w = text ? Array.from(text).length * 13 + 22 : between(78, 150), x = mine ? W - 62 - w : 62;
                rows += `<rect x="${x}" y="${y}" width="${w}" height="26" rx="9" fill="${mine ? hsl(h, 60, 80) : hsl(h, 10, 99)}"/>`
                    + (text ? `<text x="${x + 11}" y="${y + 18}" font-size="13" font-family="sans-serif" fill="${hsl(h, 20, 24)}">${esc(text)}</text>` : `<rect x="${x + 11}" y="${y + 11}" width="${w - 22}" height="4" rx="2" fill="${hsl(h, 14, 50, .4)}"/>`)
                    + dot(mine ? W - 45 : 45, y + 13, 11, hsl(h + i * 40, 34, 68));
                y += 37;
            }
            return full(hsl(h, 20, 92)) + `<rect width="${W}" height="40" fill="${hsl(h, 14, 98)}"/><rect x="${W / 2 - 34}" y="18" width="68" height="6" rx="3" fill="${hsl(h, 14, 36, .6)}"/>` + rows;
        },
    };
    /** 失焦的颜色：上下两色打底，主体一团在中间偏一点，光从一角进来，再散几块杂色。 */
    const haze = ({ sky, body, light, bits = [] }) => {
        const side = pick([-1, 1]), cx = W * (.5 + side * between(.04, .16)), cy = H * between(.54, .66);
        const blob = (x, y, a, b, c) => dot(x, y, a, hsl(...c), b, `transform="rotate(${between(-30, 30)} ${x} ${y})"`);
        return full(grad(sky.map(c => hsl(...c)))) + soft(5, blob(W * (.5 - side * .52), H * between(-.1, .1), 170, 120, light)
            + bits.map(c => blob(between(0, W), between(H * .1, H), between(56, 100), between(40, 70), c)).join('')
            + (body ? blob(cx, cy, between(92, 116), between(70, 88), body) : ''));
    };
    const scene = photoScene(desc);
    const art = scenes[scene]?.() ?? haze(tones(scene, desc, { night, dusk, pick }));
    const finish = scene === 'screen' ? '' : full(grad(['hsl(30 40% 50% / 0)', 'hsl(30 40% 50% / 0)', 'hsl(240 40% 5% / .3)'], true, 'r=".9"')) + `<rect width="${W}" height="${H}" filter="url(#${id}g)" opacity=".16"/>`;
    return { scene, html: `<defs>${defs}${[1, 3.4, 6.4, 8.5, 40].map((v, i) => `<filter id="${id}b${i + 1}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${v}"/></filter>`).join('')}`
        + `<filter id="${id}g"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="1" seed="${fakePhotoSeed(desc) % 97}"/><feColorMatrix type="saturate" values="0"/></filter></defs>${art}${finish}` };
}

/** 照片底下那句描述：短的直接写完，长的先露两行、点开看全。 */
export function photoNote(desc) {
    const text = String(desc ?? '').trim();
    if (!text) return '';
    return Array.from(text).length > 30
        ? `<figcaption><details><summary aria-label="照片描述，点开看全"><span>${esc(text)}</span></summary></details></figcaption>`
        : `<figcaption><span>${esc(text)}</span></figcaption>`;
}

/** @param {{desc?:string, cls?:string}} o desc：照片拍的是什么 */
export function fakePhoto({ desc = '', cls = '' } = {}) { // 聊天里（lv-shot）描述写在照片下面，其余压在底边
    const text = String(desc ?? ''), seed = fakePhotoSeed(text);
    const square = (seed >>> 8) % 3 === 0 ? 1 : 0; // 4:3 为主，约三成 1:1，随描述稳定
    const H = square ? W : 240;
    const { scene, html } = painter(text, H, 'lvp' + seed.toString(36));
    return `<figure class="lv-fakephoto ${cls}" style="--lv-photo-ratio:${FAKE_PHOTO_RATIOS[square]}" data-scene="${scene}">`
        + `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${html}</svg>${photoNote(text)}</figure>`;
}
