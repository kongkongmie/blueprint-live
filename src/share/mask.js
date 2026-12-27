export const SELF = '我', OTHER = 'TA';

// 一次匹配，未遮盖的长名字也占位，避免其中的短名被二次替换。
export function masker(mine, others, options) {
    const names = new Map();
    for (const [list, hidden] of [[others,options.maskThem !== false],[mine,options.maskMe !== false]]) {
        for (const raw of list) {
            const name = raw?.trim();
            if (!name || name === SELF || (!hidden && names.has(name))) continue;
            names.set(name,hidden ? '██' : name);
        }
    }
    const keys = [...names.keys()].sort((a,b) => b.length-a.length);
    if (!keys.length) return text => text;
    const pattern = new RegExp(keys.map(key => key.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'gu');
    return text => text.replace(pattern,(name,i) => {
        // 单字仅在独立、点名或称呼语境替换，避免「雨」误伤「下雨天」。
        const before = text.slice(0,i), after = text.slice(i+name.length);
        if ([...name].length === 1 && !/[@＠]$/u.test(before)
            && !(/(?:^|[^\p{L}\p{N}]|叫|找|问|给|和|是|请)$/u.test(before)
                && /^(?:$|[^\p{L}\p{N}]|说|来|在|呢|吗|呀|的|去|要|跟|和)/u.test(after))) return name;
        return names.get(name);
    });
}
