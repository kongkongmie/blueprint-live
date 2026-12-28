// 唯一的请求装配器：按 prompt-layout.js 的词条表从上往下拼，相邻同 role 合成一条消息。
// 模板先认宏再填资料，所以聊天原文、角色卡里带的 {{setvar}} 之类不会被执行；只有 {{// 备注}} 会拿掉。
import { dropComments, expandMacros, fillNames } from './macros.js';
import { describeBlock, normalizeLayout } from './prompt-layout.js';
import { promptLabel, renderTemplate, resolvePrompt } from './prompts.js';

// 不靠资料、开着就发的词条。其余词条由调用方给出内容，没给就当这次用不上。
const FIXED = new Set(['head_core', 'head_grant', 'head_mission', 'archive_open', 'archive_close', 'core_output', 'bilingual', 'confirm', 'format', 'tail', 'rich_rules', 'photo_rules', 'photo_draw', 'retract_rules']);

export function estimateTokens(text) {
    let n = 0;
    for (const ch of String(text)) n += ch.codePointAt(0) >= 0x2e80 ? 1 : 0.3;
    return Math.ceil(n);
}
export const messageTokens = messages => messages.reduce((n, m) => n + estimateTokens(m.content), 0);

/** render[词条编号](tpl) 返回要发的文字；固定词条直接用自己的模板。 */
export function assembleRequest(settings, scene, render = {}, { charName = '', userName = '', bondTask } = {}) {
    const layout = normalizeLayout(settings?.prompts?.layouts?.[scene], scene);
    const enabled = new Set(layout.filter(b => b.enabled).map(b => b.id));
    if (!enabled.has('rich_rules')) {
        for (const id of ['photo_rules', 'photo_draw', 'retract_rules', 'share_rules']) enabled.delete(id);
    }
    if (!settings?.draw?.enabled) enabled.delete('photo_draw');
    // 总表用整行注释标出条件，先按本轮能力裁剪，再展开宏。
    const table = (text, { web, share = true, can } = {}) => text.split('\n').filter(line => {
        const key = /\{\{\/\/(photo_draw|retract_rules|share_rules|web|mood|pat|bilingual)\}\}/.exec(line)?.[1];
        if (key === 'web') return web && share && enabled.has('share_rules');
        if (key === 'bilingual') return !!can?.bilingual && !enabled.has('bilingual'); // 全局的「双语增强」开着就够了，不重复要求
        if (key === 'mood' || key === 'pat') return !!can?.[key];
        return !key || (key !== 'share_rules' || share) && enabled.has(key);
    }).join('\n');
    const slots = new Map();
    const names = { charName, userName };
    const raw = (text, extra) => {
        const vars = { charName, ...extra };
        const local = new Map(slots);
        const out = renderTemplate(expandMacros(text, names, local), vars).trim();
        for (const [key, value] of local) if (slots.get(key) !== value) slots.set(key, renderTemplate(value, vars));
        return out;
    };
    const tpl = (id, vars) => {
        const def = resolvePrompt(id, settings), text = def.system ?? def.text;
        const original = resolvePrompt(id).system ?? resolvePrompt(id).text;
        // 改过的词条漏了 {{setvar}} 时，尾部格式沿用默认那一句。
        if (text !== original) raw(original, vars);
        return id === 'chat_rich_rules' ? raw(table(text, vars), { ...vars, bilingualNames: vars?.can?.bilingual }) : raw(text, vars);
    };
    tpl.raw = raw;

    // 整理设定要保留原料里的 {{char}} 占位；群里没有唯一的 {{char}}，只换用户。
    const named = text => scene === 'clean' ? text : fillNames(text, scene === 'group' ? { charName: '{{char}}', userName } : names);
    const parts = [];
    const blocks = layout.map(block => {
        const info = describeBlock(block, scene);
        let text = '';
        if (enabled.has(block.id)) {
            if (bondTask && block.id === 'task') text = tpl(bondTask.id, bondTask.vars);
            else if (bondTask && (block.id === 'identity' || info.group === '任务' && block.id !== 'core_output')) text = '';
            else if (block.kind === 'custom') text = raw(block.text);
            else if (Object.hasOwn(render, block.id)) text = String(render[block.id](tpl) || '').trim();
            else if (FIXED.has(block.id)) text = tpl(info.template);
            // 没开的任务在尾部不留空行；开着的每块【标题】前空一行，分得清。
            if (block.id === 'format') text = text.replace(/(<live>)([\s\S]*?)(<\/live>)/, (_, a, body, b) => [a, ...body.split('\n').filter(line => line.trim()).flatMap((line, i) => i && /^【[^】]+】$/.test(line.trim()) ? ['', line] : [line]), b].join('\n'));
        }
        text = named(dropComments(text)).trim();
        const empty = !text;
        if (!empty) parts.push({ id: block.id, role: info.role, text, split: info.split, group: info.group });
        return { id: block.id, kind: block.kind, title: info.title, group: info.group, role: info.role, tokens: empty ? 0 : estimateTokens(text), empty, text };
    });

    const messages = [], owner = new Map();
    for (const part of parts) {
        const last = messages.at(-1);
        if (last && last.role === part.role && !part.split) last.content += '\n\n' + part.text;
        else messages.push({ role: part.role, content: part.text });
        owner.set(part.id, messages.at(-1));
    }
    const fixed = parts.filter(part => part.group === '头尾').reduce((n, part) => n + estimateTokens(part.text), 0);
    const tokens = messageTokens(messages);
    return { messages, blocks, parts, messageOf: id => owner.get(id), tokens, headTailTokens: Math.min(tokens, fixed), bodyTokens: Math.max(0, tokens - fixed) };
}

/** 没有对话的后台任务：一份资料 + 一个任务。 */
export function buildTask(settings, scene, render, names) {
    return assembleRequest(settings, scene, { input: () => promptLabel(settings, 'taskStart'), ...render }, names);
}
