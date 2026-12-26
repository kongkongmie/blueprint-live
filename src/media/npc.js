// 与蓝图 V145 保持同一画风表和名字清洗。种子分两种：
// 用着蓝图预设头像的照搬它的种子协议（聊天编号|名字），正文和手机是同一张脸，正文那边本来就这样发；
// 没装预设的只发盐加原标识的短哈希，认不出聊天和名字。
import { chatLoaded } from '../core/host-st/story-chat.js';
import { sha256 } from '../core/account.js';
import { newId } from '../core/uuid.js';

const API = 'https://api.dicebear.com/';
const BG = 'b6e3f4,c0aede,d1d4f9,ffd5dc,ffdfbf,e8dfc9,cde8d4';
// [网址里的名字, 中文名, 画师, 协议, 女性要关掉的参数, 组, 选项]
//   组：人像 / 其它（剪影、抽象、会动的）；选项：v10 = 只在 10.x 接口里有；own = 用它自己的底色；anim = 会动
export const STYLES = [
    ['notionists', '手绘线稿', 'Zoish', 'CC0 1.0', 'beardProbability'],
    ['lorelei', '洛蕾莱线描', 'Lisa Wischofsky', 'CC0 1.0', 'beardProbability'],
    ['adventurer', '冒险者', 'Lisa Wischofsky', 'CC BY 4.0', ''],
    ['micah', '杂志插画', 'Micah Lanier', 'CC BY 4.0', 'facialHairProbability'],
    ['open-peeps', '手绘小人', 'Pablo Stanley', 'CC0 1.0', 'facialHairProbability'],
    ['croodles', '涂鸦脸', 'vijay verma', 'CC BY 4.0', 'beardProbability,mustacheProbability'],
    ['pixel-art', '像素小人', 'DiceBear', 'CC0 1.0', 'beardProbability'],
    ['personas', '人设卡通', 'Draftbit', 'CC BY 4.0', 'facialHairProbability'],
    ['toon-head', '卡通大头', 'Johan Melin', 'CC BY 4.0', 'beardProbability'],
    ['avataaars', '经典卡通', 'Pablo Stanley', '作者免费授权', 'facialHairProbability'],
    ['dylan', '潮流扁平', 'Natalia Spivak', 'CC BY 4.0', 'facialHairProbability'],
    ['big-smile', '大笑脸', 'Ashley Seo', 'CC BY 4.0', ''],
    ['miniavs', '迷你小人', 'Webpixels', 'CC BY 4.0', 'mustacheProbability'],
    ['notionists-neutral', '线稿·只有脸', 'Zoish', 'CC0 1.0', ''],
    // v20261126.4 咩咩挑的：剪影、抽象、会动的（DiceBear 新出的风格在 10.x 接口里）
    ['shadows', '剪影', 'DiceBear', 'CC0 1.0', '', 'other', 'v10'],
    ['cameo', '小圆脸', 'DiceBear', 'CC0 1.0', '', 'other', 'v10'],
    ['rings', '光环', 'DiceBear', 'CC0 1.0', '', 'other', 'v10 own'],
    ['glass', '玻璃', 'AnimatedDiceBear', 'CC0 1.0', '', 'other', 'v10 own anim'],
    ['planets', '星球', 'AnimatedDiceBear', 'CC0 1.0', '', 'other', 'v10 own anim'],
    ['gaze', '注视', 'AnimatedDiceBear', 'CC0 1.0', '', 'other', 'v10 own anim'],
    ['pixelbot', '像素机器人', 'AnimatedDiceBear', 'CC0 1.0', '', 'other', 'v10 own anim'],
    ['bottts', '机器人', 'Pablo Stanley', '作者免费授权', '', 'other'],
    ['bottts-neutral', '机器人·只有脸', 'Pablo Stanley', '作者免费授权', '', 'other'],
];
const has = (st, flag) => String(S[st]?.[6] || '').split(' ').includes(flag);
const S = Object.fromEntries(STYLES.map(s => [s[0], s]));
const cleanName = n => String(n || '').replace(/[*_`~#>]/g, '').split(/[（(]/)[0].trim().slice(0, 24);
export function guessSex(desc) {
    const s = String(desc || '');
    const f = (s.match(/她|女|姐|妹|妈|母|妻|娘|婆|姑|嫂|姨|小姐|夫人|公主|皇后|少女/g) || []).length;
    const m = (s.match(/他(?!们)|男|哥|弟|爸|父|夫(?!人)|叔|爷|伯|先生|少爷|王子|皇帝|少年/g) || []).length;
    return f > m ? 'f' : m > f ? 'm' : '';
}

export const diceUrl = src => typeof src === 'string' && src.startsWith(API) && /^(9|10)\.x\/[a-z-]+\/svg\?seed=/.test(src.slice(API.length)) ? src : '';

// 没给存档盐时用本次运行的临时盐，宁可头像会变，也不发原文。
const passing = newId();
const mask = (salt, identity) => sha256(`${salt}\n${identity}`).slice(0, 24);

// 预设重载时 win.BlueprintNPC 会短暂消失，见过一次就记住，脸不能跟着换。
const seen = new WeakSet();
/** 手机自己的「换一张 / 换画风」也写这两处记录，带 byLive / blueprintLiveNpc 标记的不算装了预设。 */
function usesPreset(c, win) {
    if (win?.BlueprintNPC) { seen.add(win); return true; }
    if (win && seen.has(win)) return true;
    const prefs = c.extensionSettings?.blueprintNPC, meta = c.chatMetadata;
    return !!(prefs && !prefs.byLive) || !!(meta?.blueprintNPC && !meta.blueprintLiveNpc);
}

export function npcFace(c, win, name, sex = '', preview = '', salt = passing) {
    const n = cleanName(name);
    const preset = usesPreset(c, win);
    const prefs = c.extensionSettings?.blueprintNPC ?? {};
    const people = c.chatMetadata?.blueprintNPC;
    const person = Object.hasOwn(people ?? {}, n) ? people[n] : {};
    const chat = c.getCurrentChatId?.() || '';
    const pixel = win?.document?.documentElement?.getAttribute?.('data-bp-tone') === 'pixel';
    const style = Object.hasOwn(S, prefs.style) ? prefs.style : 'mix';
    const st = Object.hasOwn(S, preview) ? preview : style === 'mix' ? (pixel ? 'pixel-art' : 'notionists') : style;
    const state = { style, chat, on: prefs.on !== false, hidden: !!person?.hide, sex: person?.sex || '', src: '' };
    if (!n || n === '?' || !state.on || (state.hidden && !preview)) return state;
    if (!preview && typeof win?.BlueprintNPC?.url === 'function') {
        try { return { ...state, src: diceUrl(win.BlueprintNPC.url(n)) }; } catch { /* 预设重载期间本地推导 */ }
    }
    const identity = `${chat}|${n}${person?.salt ? '#' + person.salt : ''}`;
    let q = `seed=${preset ? encodeURIComponent(identity) : mask(salt, identity)}` + (has(st, 'own') ? '' : `&backgroundColor=${BG}`);
    if ((state.sex || sex) === 'f' && S[st][4]) q += S[st][4].split(',').map(k => `&${k}=0`).join('');
    state.src = `${API}${has(st, 'v10') ? '10.x' : '9.x'}/${st}/svg?${q}`;
    return state;
}

export async function changeNpc(c, win, name, chat, action, value, save = async () => {}) {
    const n = cleanName(name);
    if (!n || ['__proto__', 'prototype', 'constructor', '?'].includes(n)) throw new Error('名字无效');
    const preset = usesPreset(c, win);
    // 装上预设以后，这些记录就归预设了。
    if (win?.BlueprintNPC) {
        delete c.extensionSettings?.blueprintNPC?.byLive;
        delete c.chatMetadata?.blueprintLiveNpc;
    }
    if (action === 'style') {
        if (value !== 'mix' && !Object.hasOwn(S, value)) throw new Error('未知画风');
        const prefs = c.extensionSettings.blueprintNPC ??= { on: true, ...(!preset && { byLive: true }) };
        prefs.style = value === 'mix' ? 'auto' : value;
        c.saveSettingsDebounced?.();
    } else {
        if (!chat || c.getCurrentChatId?.() !== chat || !chatLoaded(c)) throw new Error('请在当前聊天重新打开资料卡');
        const meta = c.chatMetadata;
        const before = structuredClone({ blueprintNPC: meta.blueprintNPC, blueprintLiveNpc: meta.blueprintLiveNpc });
        if (!preset && !meta.blueprintNPC) meta.blueprintLiveNpc = true;
        const all = meta.blueprintNPC ??= {};
        const p = { ...all[n] };
        if (action === 'reroll') { p.salt = (Number(p.salt) || 0) + 1; p.hide = false; }
        else if (action === 'sex' && ['m', 'f'].includes(value)) p.sex = p.sex === value ? '' : value;
        else if (action === 'hide') p.hide = !p.hide;
        else if (action === 'reset') { delete p.salt; delete p.sex; delete p.hide; }
        else throw new Error('未知操作');
        if (Object.keys(p).length) all[n] = p; else delete all[n];
        try { await save(); } catch (error) {
            for (const [key, old] of Object.entries(before)) if (old === undefined) delete meta[key]; else meta[key] = old;
            throw error;
        }
    }
    win?.BlueprintNPC?.repaint?.();
}
