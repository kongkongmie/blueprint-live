// 每位联系人单独设的两样：talkAmount 说话多少、postAmount 发动态多少。没设或值不认得就当默认（空字符串）；正文里的小号没单独设时跟着号主。
export const PROMPT_AMOUNTS = Object.freeze(['less', 'normal', 'more', 'free']);
export const POST_AMOUNTS = Object.freeze(['less', 'often', 'free', 'none']);
export const PERSON_LEVELS = Object.freeze({ talkAmount: PROMPT_AMOUNTS, postAmount: POST_AMOUNTS });

export function personLevel(contacts, id, key) {
    const own = contact => PERSON_LEVELS[key].includes(contact?.[key]) ? contact[key] : '';
    return own(contacts?.[id]) || own(contacts?.[contacts?.[id]?.altOf]);
}

/** 单独设过的人按档归到一起：[[档, [名字…]]…]。 */
export function byLevel(contacts, ids, key) {
    return PERSON_LEVELS[key].map(level => [level, ids.filter(id => personLevel(contacts, id, key) === level).map(id => contacts[id].name)])
        .filter(([, names]) => names.length);
}
