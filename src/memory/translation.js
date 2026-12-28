// 双语气泡：行末的〔译文〕从正文里拆出来，单独存成 translation。只给开了「双语气泡」的人用。
// 引用、撤回、搜索、朗读、给模型看的历史都用原文；漏写就是普通消息，写歪了也不把括号露出来。
const HAN = /\p{Script=Han}/u;
const LABEL = /^(?:中文|普通话)?(?:译文|翻译)\s*[:：]\s*/;
const EMPTY = /^(?:无|略|同上|没有|中文|(?:中文|普通话)?译文|(?:无需|不需要|不用).{0,6})?[。.]?$/;
// 写成别的括号：标明是译文的都认；没标明的，只认外语后面方括号里的中文。
const LABELED = /^(.*\S)\s*[（([［【]\s*((?:中文|普通话)?(?:译文|翻译)\s*[:：][^（）()[\]［］【】]+)[）)\]］】]\s*$/;
const BOXED = /^(.*\S)\s*[[［【]([^[\]［］【】]+)[\]］】]\s*$/;
const bare = text => text.replace(/[\s\p{P}]/gu, '');

export function splitTranslation(raw) {
    let text = String(raw ?? ''), found = [];
    const take = (_, inner) => { found.push(inner); return ''; };
    if (!/[〔〕]/.test(text)) {
        const [, before, inner] = LABELED.exec(text) ?? (([all, a, b] = []) => all && !HAN.test(a) && HAN.test(b) ? [all, a, b] : [])(BOXED.exec(text) ?? []);
        if (inner) [text, found] = [before, [inner]];
        else if (/^(?:中文|普通话)?译文\s*[:：]/.test(text.trim())) [text, found] = ['', [text]];
    }
    for (let last; last !== text;) { last = text; text = text.replace(/[ \t]*〔([^〔〕]*)〕/g, take); }
    text = text.replace(/[ \t]*〔([^〔〕]*)$/, take).replace(/[〔〕]/g, '').trim();
    const translation = found.map(part => part.trim().replace(LABEL, '').replace(/^([^（(［[【]*)[）)\]］】]$/, '$1').trim())
        .filter(part => !EMPTY.test(part)).join(' ');
    return { text, translation: bare(translation) === bare(text) ? '' : translation };
}

/** 图片描述、备注、地点这些不拆译文，只把〔〕换成平常的括号。 */
function plain(value) {
    if (typeof value === 'string') return value.replace(/〔\s*〕/g, '').replaceAll('〔', '（').replaceAll('〕', '）');
    if (Array.isArray(value)) return value.map(plain);
    return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)])) : value;
}

const SPOKEN = ['text', 'voice'];
/** 一条气泡；整条只有译文、没有原文时，字就当原文。 */
export function translated(bubble) {
    if (!bubble || ![...SPOKEN, 'retract'].includes(bubble.kind)) return plain(bubble);
    const { text, translation } = splitTranslation(bubble.text);
    return { ...bubble, text: text || translation, ...(bubble.quoteKeyword && { quoteKeyword: splitTranslation(bubble.quoteKeyword).text || plain(bubble.quoteKeyword) }),
        ...(text && translation && bubble.kind !== 'retract' && { translation }) };
}

/** 整轮回复：译文单独占一行的，归到上一句。 */
export function withTranslations(parsed) {
    const bubbles = [];
    for (const bubble of parsed.bubbles) {
        const prev = bubbles.findLast(b => SPOKEN.includes(b.kind));
        if (bubble.kind === 'text') {
            const { text, translation } = splitTranslation(bubble.text);
            if (!text && (!translation || prev && !prev.translation)) {
                if (prev && translation && bare(translation) !== bare(prev.text)) prev.translation = translation;
                if (prev && bubble.innerVoice) prev.innerVoice ??= bubble.innerVoice;
                continue;
            }
        }
        bubbles.push(translated(bubble));
    }
    return { ...parsed, bubbles, candidates: plain(parsed.candidates) };
}
