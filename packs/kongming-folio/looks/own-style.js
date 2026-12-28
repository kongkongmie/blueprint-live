// 把「自己写」的样式套到气泡上：一张样式表管全部消息，改了不用重画聊天。
import { cleanBubbleCss } from '../../../src/apps/kit.js';

/** 拼进样式表的是重洗过、由记号重新写出来的声明，里头不可能有括号外的 } 或 <。 */
export function ownRules(raw) {
    const css = cleanBubbleCss(raw);
    return [['me', 'mine'], ['ta', 'theirs']].filter(([side]) => css[side])
        .map(([side, cls]) => `#bp-live-root#bp-live-root#bp-live-root .lv-${cls}[data-bub=own]:not([data-bubble-saved]) .lv-skin{${css[side].replace(/\n/g, '')}}`).join('\n');
}
export function applyOwnStyle(root, raw) {
    const doc = root?.ownerDocument;
    if (!doc?.createElement || !root.querySelector) return;
    const rules = ownRules(raw);
    let style = root.querySelector('style[data-own-bubble]');
    if (!style) {
        if (!rules) return;
        style = doc.createElement('style');
        style.setAttribute('data-own-bubble', '');
        root.append(style);
    }
    if (style.textContent !== rules) style.textContent = rules;
}
