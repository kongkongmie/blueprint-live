// 清洗请求：总任务 + 这次要的分区 + 输出格式。首次和更新共用分区与格式。纯函数，不碰存储和网络。
import { renderTemplate, resolvePrompt } from '../prompts.js';
import { buildTask, messageTokens } from '../request.js';
import { sectionOf } from './sections.js';
import { cutSegments, renderSegments } from './segments.js';

/** 分区 → 词条。parse.js 按标题收回来。 */
export const SECTION_PROMPTS = Object.freeze({
    people: 'clean_contacts', world: 'clean_world', relations: 'clean_relations', cast: 'clean_cast',
    groups: 'clean_groups', if: 'clean_if', places: 'card_clean_places', prior: 'clean_prior', user: 'clean_user_memory',
});
export const FIRST_SECTIONS = Object.freeze(['people', 'world', 'relations', 'cast', 'groups', 'if', 'places']);
export const UPDATE_SECTIONS = Object.freeze(['people', 'world', 'relations', 'cast', 'groups', 'if']);
export const STORY_SECTIONS = Object.freeze([...FIRST_SECTIONS, 'prior', 'user']);
const FIRST = '手机舞台资料', UPDATE = '更新手机资料';

/** 输出格式词条只留这次要的几块；格式里没列的分区（所在地、前情这些）把标题补在后面。更新时换标题。 */
export function cleanFormat(text, wanted, { updating = false, sections = [] } = {}) {
    const [body, ...tail] = String(text).split(/^(?=\{\{setvar::)/m);
    const seen = new Set();
    let keep = true;
    const lines = body.trimEnd().split('\n').filter(line => {
        const key = /^##\s/.test(line) ? sectionOf(line) : undefined;
        if (key !== undefined) { if (key) seen.add(key); keep = !key || wanted.includes(key); }
        return keep;
    });
    const extra = wanted.flatMap((key, i) => seen.has(key) ? [] : (sections[i]?.match(/^## .+$/gm) ?? []).map(title => title + '\n（照前面这一块的要求写）'));
    const end = tail.join('') || `{{setvar::${FIRST}::【${FIRST}】\n（按上面的格式写完整资料）}}`;
    const out = [...lines, ...extra, end].join('\n');
    return updating ? out.replaceAll(FIRST, UPDATE) : out;
}

/**
 * sources: [{ title, content }]，只收已经选好的素材。current 有值就是更新。
 * 返回的 segments 要留到解析时搬原文用。
 */
export function buildCleanRequest({ settings = null, charName = '', sources = [], sections, current } = {}) {
    const cut = cutSegments(sources, { charName });
    if (!cut.segments.length) return { messages: [], blocks: [], tokens: 0, ...cut };
    const updating = current !== undefined, id = updating ? 'card_clean_update' : 'card_clean';
    const wanted = sections ?? (updating ? UPDATE_SECTIONS : FIRST_SECTIONS);
    const vars = { charName: String(charName ?? ''), extractBlock: renderSegments(cut), currentBlock: String(current ?? '').trim() || '（还没有）' };
    const { messages, blocks } = buildTask(settings, 'clean', {
        source: () => renderTemplate(resolvePrompt(id, settings).user, vars),
        task: tpl => {
            const texts = wanted.map(key => tpl(SECTION_PROMPTS[key], { charName }));
            return [tpl(id, vars), ...texts, tpl.raw(cleanFormat(resolvePrompt('card_clean_format', settings).text, wanted, { updating, sections: texts }))].join('\n\n');
        },
    }, { charName });
    return { messages, blocks, tokens: messageTokens(messages), ...cut };
}

/** 更新时给模型对照的现有资料。parts 是 resolveDossier 的结果，names 是已有联系人。 */
export function currentText({ world, relations, cast, ifSetting } = {}, names = []) {
    return [['联系人', names.join('、')], ['世界观', world], ['关系图', relations], ['人物总览', cast], ['IF设定', ifSetting]]
        .filter(([, text]) => String(text ?? '').trim()).map(([title, text]) => `## ${title}\n${String(text).trim()}`).join('\n\n');
}
