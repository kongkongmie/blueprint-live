import { normalizeLayouts } from './prompt-layout.js';
// 外部可管理提示词引擎：读取扩展/prompts/templates.js 的默认模板，叠加 settings.prompts.overrides，
// 渲染 {{var}} 占位符，并支持列出 / 校验 / 导入导出。业务代码不硬编码提示词正文。
import { appInfo, DEFAULT_NAMES } from '../social/feed-names.js';
import { byLevel, personLevel, PROMPT_AMOUNTS } from './person-level.js';
import { PROMPT_LABELS, PROMPT_TEMPLATES } from '../../prompts/templates.js';

/** 动态上限为空（不限）时：默认模板里的硬上限句整句去掉；只限一项就只写那一项。自定义措辞里残留的变量显示「不限」。 */
export function renderFeedTemplate(template, vars = {}) {
    const free = k => vars[k] == null || vars[k] === '';
    const sentence = '新帖最多 {{maxPosts}} 条，评论和回复合计最多 {{maxComments}} 条。';
    let text = String(template ?? '');
    if (free('maxPosts') || free('maxComments')) {
        const kept = free('maxPosts') && free('maxComments') ? '' : free('maxPosts') ? '评论和回复合计最多 {{maxComments}} 条。' : '新帖最多 {{maxPosts}} 条。';
        text = text.replace(sentence, kept);
    }
    return renderTemplate(text, { ...vars, maxPosts: free('maxPosts') ? '不限' : vars.maxPosts, maxComments: free('maxComments') ? '不限' : vars.maxComments });
}

/** 「NPC 动态多少」的追加规则：few 不追加；其余在条数上限和「格式必须严格遵照如下要求：」之前插一行，已有模板文字一字不动。 */
export function withFeedNpcRule(text, settings, level) {
    const share = { normal: '三成', many: '五成' }[level];
    if (!share) return text;
    const rule = renderTemplate(resolvePrompt('feed_npc_rules', settings).text, { npcShare: share });
    return insertFeedRule(text, rule);
}

function insertFeedRule(text, rule) {
    const lines = String(text).split('\n');
    let at = lines.findIndex(l => /^(新帖最多|评论和回复合计最多|格式必须严格遵照如下要求)/.test(l));
    if (at < 0) at = lines.length;
    while (at && !lines[at - 1].trim()) at--;
    lines.splice(at, 0, rule);
    return lines.join('\n');
}

/** 微博小号的写法，插在同一个位置。owner = 这次可以写谁的小号。 */
export function withFeedAltRule(text, settings, owner) {
    const rule = renderTemplate(resolvePrompt('feed_alt_rules', settings).text, { altOwner: owner });
    return rule.trim() ? insertFeedRule(text, rule) : text;
}

/** 动态任务全文：条数上限、路人、小号、正文里的手机，按设置拼好。altOwner 为空 = 这次没人能开小号。 */
export function feedTask(settings, id, { altOwner = '', floor = false, real, feed, contacts = {}, people = [] } = {}) {
    const named = appRules(settings, feed), base = renderFeedTemplate(resolvePrompt(id, settings).text, settings.feed);
    let text = withFeedNpcRule(named ? insertFeedRule(base, named) : base, settings, settings.feed.npcLevel);
    // 不发新帖、又还没有小号的人，不用再教 TA 开一个
    const quiet = people.some(id => contacts[id]?.name === altOwner && personLevel(contacts, id, 'postAmount') === 'none' && !feed?.alts?.[id]);
    if (altOwner && !quiet) text = withFeedAltRule(text, settings, altOwner);
    const posting = postRule(settings, contacts, people);
    if (posting) text = insertFeedRule(text, posting);
    if (floor) text = insertFeedRule(text, resolvePrompt('feed_floor_task', settings).text);
    return real ? insertFeedRule(text, realRule(settings, real, feed)) : text;
}

/** 这次看得见、又单独设过「发动态多少」的人，合成一行；没人设过是空的。 */
function postRule(settings, contacts, people) {
    const who = byLevel(contacts, people, 'postAmount').map(([level, names]) => promptLabel(settings, 'post' + postSuffix[level], { names: names.join('、') })).filter(Boolean);
    return who.length ? renderTemplate(resolvePrompt('feed_person_rules', settings).text, { posters: who.join('；') }) : '';
}

/** 应用改过名、写过说明才有的几句；没改过是空的。 */
function appRules(settings, feed) {
    return Object.entries(DEFAULT_NAMES).flatMap(([key, app]) => {
        const { name, about, label } = appInfo(feed, key);
        return [name && 'feed_app_name', about && 'feed_app_about'].filter(Boolean)
            .map(id => renderTemplate(resolvePrompt(id, settings).text, { app, appName: label, crowd: about }));
    }).join('\n');
}

/** 混真热点的写法和候选清单；「看情况」再加一条世界对不上就不放，应用改过的再看合不合这个应用。 */
function realRule(settings, { mode, content }, feed) {
    const max = settings.feed.maxPosts;
    const count = max == null ? '几条（和自己编的微博差不多多）' : `最多 ${Math.floor(max / 2)} 条`;
    const { name, about, label } = appInfo(feed, 'weibo');
    const fit = mode === 'auto' ? [resolvePrompt('feed_real_fit', settings).text] : [];
    if (fit.length && (name || about)) fit.push(renderTemplate(resolvePrompt('feed_real_fit_app', settings).text, { appName: label }));
    return [...fit, renderTemplate(resolvePrompt('feed_real_rules', settings).text, { count, content })].join('\n');
}

/** 放进请求的动态任务。改过的词条漏了 {{setvar}} 时，尾部格式沿用默认那一句。 */
export function feedBlock(tpl, settings, id, options) {
    tpl.raw(feedTask({ ...settings, prompts: { ...settings.prompts, overrides: {} } }, id, options));
    return tpl.raw(feedTask(settings, id, options));
}

export function renderTemplate(template, vars = {}) {
    return String(template ?? '').replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (whole, k) => vars[k] == null && /^(?:user|char)$/i.test(k) ? whole : String(vars[k] ?? '')); // 名字留给装配器换
}

const hasTemplate = id => Object.prototype.hasOwnProperty.call(PROMPT_TEMPLATES, id);

/** 默认写法的指纹。改词条时记下当时的，之后默认变了就能认出来。 */
export function promptBase(id) {
    const def = PROMPT_TEMPLATES[id];
    let n = 5381;
    for (const ch of [def.system, def.user, def.text].join('\u0000')) n = (Math.imul(n, 33) ^ ch.codePointAt(0)) >>> 0;
    return n.toString(36);
}

export function resolvePrompt(id, settings = null) {
    const def = hasTemplate(id) ? PROMPT_TEMPLATES[id] : null; // 防 toString / constructor 冒充模板 id
    if (!def) throw new Error(`未知提示词模板：${id}`);
    const ov = settings?.prompts?.overrides?.[id];
    const out = { ...def };
    for (const field of ['text', 'system', 'user']) {
        if (typeof ov?.[field] === 'string' && ov[field].trim()) out[field] = ov[field];
    }
    return out;
}

export function listPromptTemplates(settings = null) {
    const overrides = settings?.prompts?.overrides ?? {};
    return Object.values(PROMPT_TEMPLATES).map(def => {
        const cur = resolvePrompt(def.id, settings);
        const ov = overrides[def.id] ?? {};
        const overridden = ['text', 'system', 'user'].some(f => typeof ov[f] === 'string' && ov[f].trim() && ov[f] !== def[f]);
        const pick = obj => Object.fromEntries(['text', 'system', 'user'].filter(k => typeof obj[k] === 'string').map(k => [k, obj[k]]));
        return {
            id: def.id,
            name: def.name,
            stage: def.stage,
            purpose: def.purpose,
            variables: [...def.variables],
            overridden,
            stale: overridden && ov.base !== promptBase(def.id), // 没记过指纹的是早先改的，也提醒一次
            defaults: pick(def),
            current: pick(cur),
        };
    });
}

export function validatePromptOverrides(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw.kind === 'blueprint-live-prompts' && raw.overrides && typeof raw.overrides === 'object' ? raw.overrides : raw)
        : {};
    const out = {};
    for (const [id, entry] of Object.entries(src)) {
        const def = hasTemplate(id) ? PROMPT_TEMPLATES[id] : null;
        if (!def || def.locked || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const clean = {};
        for (const field of ['text', 'system', 'user']) {
            if (typeof def[field] !== 'string') continue;
            if (typeof entry[field] === 'string' && entry[field].trim()) {
                const v = entry[field].slice(0, 12_000);
                if (v !== def[field]) clean[field] = v;
            }
        }
        if (Object.keys(clean).length) out[id] = typeof entry.base === 'string' ? { ...clean, base: entry.base.slice(0, 16) } : clean;
    }
    return out;
}

export function exportPromptBundle(settings = null) {
    return {
        kind: 'blueprint-live-prompts',
        version: 1,
        allowUserEdit: !!settings?.prompts?.allowUserEdit,
        labels: validatePromptLabels(settings?.prompts?.labels),
        layouts: normalizeLayouts(settings?.prompts?.layouts),
        overrides: validatePromptOverrides(settings?.prompts?.overrides ?? {}),
        defaults: Object.fromEntries(listPromptTemplates(null).map(t => [t.id, { name: t.name, stage: t.stage, purpose: t.purpose, variables: t.variables, ...t.defaults }])),
    };
}

export function validatePromptLabels(raw) {
    return Object.fromEntries(Object.keys(PROMPT_LABELS).filter(key => typeof raw?.[key] === 'string')
        .map(key => [key, raw[key].slice(0, 12_000)]));
}

export function promptLabel(settings, key, vars) {
    const value = settings?.prompts?.labels?.[key];
    return renderTemplate(typeof value === 'string' ? value : PROMPT_LABELS[key], vars).trim();
}

const postSuffix = { less: 'Less', often: 'Often', free: 'Free', none: 'None' };
const amountSuffix = { less: 'Less', normal: 'Normal', more: 'More', free: 'Free' };

export function promptAmount(settings, kind, vars, level = '') {
    const value = level || settings?.rules?.promptProfile?.amount;
    return promptLabel(settings, kind + (PROMPT_AMOUNTS.includes(value) ? amountSuffix[value] : 'More'), vars);
}

/** 和一个人说话：TA 单独设过就按 TA 的，没设跟着全局。 */
export const talkAmount = (settings, kind, contacts, id, vars) => promptAmount(settings, kind, vars, personLevel(contacts, id, 'talkAmount'));

/** 群里按全局，单独设过的几个人再点一句谁话多谁话少。 */
export function groupAmount(settings, contacts, ids) {
    const people = byLevel(contacts, ids, 'talkAmount').map(([level, names]) => promptLabel(settings, 'groupTalk' + amountSuffix[level], { names: names.join('、') })).filter(Boolean);
    return promptAmount(settings, 'group') + (people.length ? people.join('，') + '。' : '');
}

export function labeled(settings, key, content, separator = '', vars) {
    return content ? [promptLabel(settings, key, vars), content].filter(Boolean).join(separator) : '';
}
