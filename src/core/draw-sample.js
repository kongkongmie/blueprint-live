// 画师串的样图：记下每一版是哪条画师串画的，只有这条能认领那张图。样图只存酒馆用户文件里的地址。
import { chatImageSrc } from '../media/sanitize.js';

/** 新画好一张之后的最近几版：versions 和 made 一一对应。 */
export function keptVersions(before, src, styleId, keep) {
    const older = (before?.versions ?? []).map((item, i) => [item, before.made?.[i] ?? '']).filter(([item]) => item && item !== src);
    const rows = [[src, styleId], ...older].slice(0, keep);
    return { versions: rows.map(row => row[0]), made: rows.map(row => row[1]) };
}

/** 现在摆着的这一版能给谁当样图。内置画风、已经删掉的、图不在用户文件里的都不行。 → { id, name, set } | null */
export function sampleTarget(item, styles) {
    const src = chatImageSrc(item?.src);
    const made = src && item.made?.[item.versions.indexOf(src)];
    const style = styles.find(one => one.id === made && !one.builtin);
    return style ? { id: style.id, name: style.name, set: style.sample === src } : null;
}
