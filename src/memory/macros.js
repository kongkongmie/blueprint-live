// 词条里的宏：{{setvar::名::内容}} / {{getvar::名}} / {{char}} / {{user}} / {{roll}} / {{random}} / {{//注释}}。
// 只在本次请求的变量表里读写，不碰酒馆变量。

/** 成对展开大括号宏，保留尚未轮到的内层文本。 */
function macroPass(text, pattern, resolve) {
    const stack = [];
    let out = '';
    let pos = 0;
    for (const m of text.matchAll(/\{\{|\}\}/g)) {
        out += text.slice(pos, m.index);
        pos = m.index + 2;
        if (m[0] === '{{') {
            stack.push(out);
            out = '';
        } else if (stack.length) {
            const match = pattern.exec(out);
            out = stack.pop() + (match ? resolve(match) : `{{${out}}}`);
        } else {
            out += '}}';
        }
    }
    return [...stack, out + text.slice(pos)].join('{{');
}

/** 和酒馆一样，{{// 备注}} 不发给模型。角色卡、世界书、聊天原文里的也算；别的宏不动。 */
export const dropComments = text => macroPass(String(text ?? ''), /^\/\/[\s\S]*$/, () => '');

export function expandMacros(source, { userName = '', charName = '' } = {}, vars = new Map()) {
    let text = macroPass(String(source ?? ''), /^(?:\/\/[\s\S]*|trim)$/i, () => '');
    text = macroPass(text, /^roll[ :]+(\d*)d(\d+)([+-]\d+)?$/i, ([, n, sides, add]) => {
        let total = Number(add || 0);
        const rolls = Math.min(Number(n || 1), 100);
        const max = Math.max(1, Number(sides || 6));
        for (let i = 0; i < rolls; i++) total += 1 + Math.floor(Math.random() * max);
        return String(total);
    });
    text = macroPass(text, /^set(?:global)?var::([^:{}]+)::([\s\S]*)$/i, ([, key, value]) => {
        vars.set(key.trim(), value.trim());
        return '';
    });
    text = macroPass(text, /^get(?:global)?var::([^{}]+)$/i, ([, key]) => vars.get(key.trim()) || '');
    text = macroPass(text, /^random::([\s\S]+)$/i, ([, list]) => {
        const items = list.split('::');
        return items[Math.floor(Math.random() * items.length)] ?? '';
    });
    return fillNames(text, { charName, userName });
}

/** {{char}} / {{user}} / <char> / <user> 换成真名。只换名字，不展开别的宏。 */
export function fillNames(text, { charName, userName }) {
    return String(text ?? '').replace(/\{\{(user|char)\}\}|<(user|char)>/gi, (_, a, b) =>
        (a ?? b).toLowerCase() === 'user' ? userName || '用户' : charName || '对方');
}
