import { diceUrl } from '../../src/apps/kit.js';
import { webFont } from './web-font.js';
export const RAW = 'https://raw.githubusercontent.com/kongkongmie/theme-assets/main/blueprint/live/';
export const fonts = [
    { id: 'A', name: '思源宋体 ExtraLight', dir: 'folio-el', family: 'LiveFolioEL' },
    { id: 'B', name: '思源宋体 Light', dir: 'folio-light', family: 'LiveFolioLight' },
    { id: 'C', name: '朱雀仿宋', dir: 'folio-fang', family: 'LiveFolioFang' },
    { id: 'D', name: '自定义字体' },
];
const prints = ['ridge', 'cat', 'sprig', 'book', 'lute', 'crane', 'lamp', 'fish'];
const scenes = ['ferry', 'cape', 'islet', 'sails'];
function hash(text) {
    let h = 5381;
    for (const ch of String(text).normalize('NFC')) h = (Math.imul(h, 33) ^ ch.codePointAt(0)) >>> 0;
    return h;
}
export const avatarPrint = key => key === 'me' ? 'cat' : prints[hash(key) % prints.length];
export const coverPrint = name => name == null ? scenes[0] : scenes[1 + hash(name) % (scenes.length - 1)];
export function materialUrl(key, online) {
    if (!online) return '';
    const folder = prints.includes(key) ? 'portraits' : scenes.includes(key) ? 'landscapes' : '';
    return folder ? `${RAW}${folder}/${key}.webp` : '';
}
// D：上传的文件、网络字体或系统黑体。系统黑体里装了 vivo Sans 就先用它。只有网络字体要联网。
export function fontPlan(prefs, enabled, local = false) {
    const online = enabled && prefs.onlineAssets !== false;
    const id = prefs.font;
    if (id === 'D' && prefs.fontFrom === 'file' && prefs.fontFile) return { online, family: 'LiveOwn', own: prefs.fontFile.path };
    if (id === 'D' && prefs.fontFrom === 'link' && prefs.fontLink) return online ? { online, family: 'LiveOwn', link: prefs.fontLink.url } : { online, family: 'sans' };
    if (id === 'D') return { online, family: local ? 'LiveVivoLocal' : 'sans' };
    if (!online) return { online, family: 'system' };
    const face = fonts.find(f => f.dir && f.id === id) || fonts[0];
    return { online, family: face.family, base: `${RAW}fonts/${face.dir}/` };
}

// Raw CSS 按文本读取。只接受当前目录里的三位分片号和 Unicode 区间，重建字体面，不执行远端样式。
export function fontRules(text, plan) {
    if (!plan.base) return '';
    const rules = [];
    for (const [, body] of text.matchAll(/@font-face\s*\{([^{}]*)\}/g)) {
        const url = /src:\s*url\("([^"]+)"\)/.exec(body)?.[1];
        const range = /unicode-range:\s*(U\+[\dA-F,+U\s-]+);/i.exec(body)?.[1];
        if (!range || !url?.startsWith(plan.base) || !/^\d{3}\.woff2$/.test(url.slice(plan.base.length))) continue;
        rules.push(`@font-face{font-family:"${plan.family}";src:url("${url}") format("woff2");font-display:swap;unicode-range:${range}}`);
    }
    return rules.join('\n');
}
const sessions = new WeakMap();
const vivo = 'local("vivo Sans SC VF"),local("vivoSansSCVF"),local("vivo Sans"),local("vivoSans-Regular")';
async function loadFont(root, state, prefs, enabled) {
    let plan = fontPlan(prefs, enabled);
    const doc = root.ownerDocument;
    const current = () => sessions.get(root) === state && doc === root.ownerDocument;
    if (prefs.font === 'D' && !plan.own && !plan.link) {
        let local = false;
        try { await new doc.defaultView.FontFace('LiveVivoLocal', vivo).load(); local = true; } catch { /* 未安装或浏览器不开放本机字体 */ }
        if (!current()) return;
        plan = fontPlan(prefs, enabled, local);
    }
    root.dataset.typeface = plan.family;
    if (plan.family === 'LiveVivoLocal') state.style.textContent = `@font-face{font-family:LiveVivoLocal;src:${vivo};font-display:swap}`;
    if (plan.own || plan.link) {
        let ok = false;
        try {
            const css = plan.own ? `@font-face{font-family:LiveOwn;src:url("${plan.own}");font-weight:100 900;font-display:swap}`
                : (await webFont(plan.link, { signal: state.abort.signal })).css;
            if (!current()) return;
            state.style.textContent = css;
            ok = (await doc.fonts.load('16px LiveOwn', '字a')).length > 0;
        } catch { /* 文件没了、坏了或网址连不上 */ }
        if (!ok && current()) root.dataset.typeface = 'sans';
        return;
    }
    if (!plan.base) return;
    try {
        const response = await fetch(plan.base + 'font.css', { signal: state.abort.signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
        if (!response.ok) throw new Error('font.css');
        const rules = fontRules(await response.text(), plan);
        if (!rules) throw new Error('font-face');
        if (current()) state.style.textContent = rules;
    } catch {
        if (current()) root.dataset.typeface = 'system';
    }
}

export function releaseMaterials(root) {
    const state = sessions.get(root);
    if (!state) return;
    sessions.delete(root);
    state.abort.abort();
    state.observer.disconnect();
    state.style.remove();
}

export function applyAppearance(root, prefs, enabled, api) {
    const doc = root.ownerDocument;
    if (!doc?.defaultView) return;
    const online = enabled && prefs.onlineAssets !== false && doc.defaultView.navigator.onLine !== false;
    const key = [online, prefs.font, prefs.fontFrom, prefs.fontFile?.path, prefs.fontLink?.url].join('|');
    const old = sessions.get(root);
    if (old?.key === key && old.doc === doc) return;
    releaseMaterials(root);
    const abort = new AbortController();
    const style = doc.createElement('style');
    root.appendChild(style); // 跟随同一个根节点移入/移出 Document PiP
    root.dataset.typeface = 'system';
    const failed = new Set();
    function decorate(el) {
        if (abort.signal.aborted || el.querySelector('img')) return;
        const photo = el.dataset.photo || '';
        const local = photo.startsWith('/') && !photo.startsWith('//') || photo.startsWith('data:');
        const allowed = local || online && (photo.startsWith(RAW) || diceUrl(photo));
        let candidate = allowed && !failed.has(photo) ? photo : '';
        const face = el.dataset.face;
        if (!candidate && online && face && face !== 'me') {
            candidate = diceUrl(api?.npcFace?.(face, el.dataset.sex, el.dataset.style)?.src);
        }
        const src = candidate && !failed.has(candidate) ? candidate : materialUrl(el.dataset.print, online);
        if (!src || failed.has(src) || (!enabled && !src.startsWith('data:'))) {
            if (el.dataset.print === 'paper') el.dataset.unavailable = 'yes';
            return;
        }
        const img = doc.createElement('img');
        img.alt = '';
        img.draggable = false;
        img.referrerPolicy = 'no-referrer';
        img.onload = () => {
            if (abort.signal.aborted) return;
            el.dataset.loaded = candidate === src ? 'photo' : 'print';
        };
        img.onerror = () => {
            if (!src.startsWith('data:')) failed.add(src);
            img.remove();
            if (abort.signal.aborted) return;
            if (candidate === src && root.contains(el)) {
                if (photo === src) delete el.dataset.photo;
                decorate(el);
            }
        };
        el.appendChild(img);
        img.src = src;
    }
    // 抽屉、动态局部重绘也经过同一路径。只检查新插入的子树。
    const observer = new doc.defaultView.MutationObserver(records => {
        let changed = false;
        for (const record of records) for (const node of record.addedNodes) {
            if (node.nodeType !== 1 || !root.contains(node)) continue;
            const added = node.matches('[data-print]') ? [node] : node.querySelectorAll('[data-print]');
            for (const el of added) { decorate(el); changed = true; }
        }
        if (changed) markCollisions(root);
    });
    observer.observe(root, { subtree: true, childList: true });
    const state = { key, doc, observer, style, abort };
    sessions.set(root, state);
    void loadFont(root, state, prefs, online);
}

function markCollisions(root) {
    const groups = new Map();
    for (const el of root.querySelectorAll('.lv-portrait[data-print]')) {
        const group = groups.get(el.dataset.print) || [];
        groups.set(el.dataset.print, group);
        group.push(el);
    }
    for (const group of groups.values()) {
        const keys = [...new Set(group.map(el => el.dataset.identity))].sort();
        for (const el of group) el.dataset.seal = keys.length > 1 ? String(keys.indexOf(el.dataset.identity) + 1) : '';
    }
}
