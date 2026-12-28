// 输入框里手打「表情：猫猫叹气」：和 TA 的写法一样，直接当表情发。名字对得上就出图，对不上是文字表情。
import { wordSticker } from './words.js';

const TYPED = /^(?:表情\s*[：:]|[[［【]表情[\]］】])\s*(\S.*)$/;

/** 不是这种写法就原样还回去。引用、附带的卡片都留着。 */
export function typedSticker(payload, stickers, contact = null) {
    const { kind = 'text', text, sticker, stickerId, ...rest } = payload ?? {};
    const name = kind === 'text' && sticker == null && !stickerId ? TYPED.exec(String(text ?? '').trim())?.[1].replace(/\.(gif|png|jpe?g|webp)$/i, '') : '';
    if (!name) return payload;
    const hit = stickers.resolve(name, contact);
    const fields = hit ? { kind: 'sticker', sticker: hit.name, stickerId: hit.stickerId } : wordSticker(name);
    return fields ? { ...rest, ...fields } : payload;
}
