// 聊天里穿什么：气泡款和头像框。内核只认记号，长相由版式包画；认不出的记号由版式包当作没选。
import { cleanBubbleRecipe, cleanBubbleStyles, isBubbleStyle } from './bubble-recipe.js';
import { cleanBubbleCss } from './own-css.js';
export const OWN = 'own'; // 自己做 / 高级 CSS
export const NO_FRAME = 'none'; // 联系人单独不要框；全局不要就是空

export const cleanLook = id => (typeof id === 'string' && /^[a-z][a-z0-9-]{0,23}$/.test(id) ? id : '');
const key = (kind, side) => kind + (side === 'me' ? 'Me' : 'Ta');

/** 联系人单独的选择。没选的键不留。 */
export function cleanDress(raw) {
    const out = {};
    for (const kind of ['frame', 'bubble']) if (cleanLook(raw?.[kind])) out[kind] = raw[kind];
    return out;
}

/** 这条消息该穿什么。空字符串 = 照整台手机的老样子。 */
export function lookFor(prefs, side, contact = null) {
    const own = side === 'ta' ? cleanDress(contact?.dress) : {};
    const frame = own.frame || cleanLook(prefs?.[key('frame', side)]);
    const bubble = own.bubble || cleanLook(prefs?.[key('bubble', side)]);
    const base = { bubble, frame: frame === NO_FRAME ? '' : frame };
    if (isBubbleStyle(bubble)) {
        const saved = cleanBubbleStyles(prefs?.bubbleStyles).find(s => s.id === bubble);
        const other = side === 'me' ? 'ta' : 'me';
        return saved ? {...base, bubble: OWN, saved: bubble, recipe: saved.design[side] ?? (!saved.css[side] ? saved.design[other] : null), css: saved.css[side] || (!saved.design[side] ? saved.css[other] : '')} : {...base, bubble:'soft'};
    }
    if (bubble === OWN && prefs?.bubbleDesign?.[side]) { base.recipe = cleanBubbleRecipe(prefs.bubbleDesign[side]); base.css = cleanBubbleCss(prefs.bubbleCss)[side]; }
    return base;
}

/** 现在选着哪一款气泡（给选择界面打勾）。整台手机设成实色时，实的只有 TA 那边。 */
export const bubbleOn = (prefs, side) => cleanLook(prefs[key('bubble', side)]) || (side === 'me' && prefs.bubble === 'solid' ? 'soft' : prefs.bubble);

/** 换一边的气泡，返回要存的几项。两边同为柔墨或细线就收回成整台手机的 `bubble`，和没加新款时一模一样。 */
export function pickBubble(prefs, side, id) {
    const next = { me: bubbleOn(prefs, 'me'), ta: bubbleOn(prefs, 'ta'), [side]: cleanLook(id) || 'soft' };
    if (next.me === 'line' && next.ta === 'line') return { bubble: 'line', bubbleMe: '', bubbleTa: '' };
    const apart = value => (value === 'soft' ? '' : value);
    return { bubble: 'soft', bubbleMe: apart(next.me), bubbleTa: apart(next.ta) };
}
export const pickFrame = (side, id) => ({ [key('frame', side)]: id === NO_FRAME ? '' : cleanLook(id) });
export const PLAIN_LOOKS = Object.freeze({ bubble: 'soft', bubbleMe: '', bubbleTa: '', frameMe: '', frameTa: '' });
