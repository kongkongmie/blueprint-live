// 文字表情：没有图，写着一句描述的小卡。消息照样是 kind:'sticker'，多一个 words 标记，永远不去表情包里配图。
export const WORDS_MAX = 60;

/** 收成一句：换行、竖线、尖括号、方括号都去掉，太长的截断。 */
export function stickerWords(raw) {
    const text = String(raw ?? '').replace(/[[\]［］【】<>＜＞|｜\s]+/g, ' ').trim();
    const chars = Array.from(text);
    return chars.length > WORDS_MAX ? chars.slice(0, WORDS_MAX - 1).join('') + '…' : text;
}

/** 给出消息内容；一个字都没有就是 null。 */
export function wordSticker(raw) {
    const sticker = stickerWords(raw);
    return sticker ? { kind: 'sticker', sticker, words: true } : null;
}
