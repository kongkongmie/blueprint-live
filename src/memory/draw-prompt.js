// 把一句中文的照片描述写成 NovelAI 认的英文。单独发一次请求，不占聊天那一轮。
import { buildTask } from './request.js';
import { stripThinking } from './line-protocol.js';
import { isBlankNote, liveBody, tokenize } from './output-protocol.js';

const SIZE = [[/竖/, 'tall'], [/横/, 'wide'], [/方/, 'square']];
const PLACES = { chat: '手机聊天里发的照片', feed: '动态里的配图', postcard: '寄来的明信片正面' };
const TOGETHER = /你|我们|合照|合影|两个人|俩/;
const LEWD = /\b(?:nsfw|nude|nudity|naked|topless|bottomless|nipples?|areolae?|penis|pussy|vaginal?|genitals?|sex|cum|erotic|explicit|uncensored|pubic hair|see-through|underboob|cameltoe)\b/i;

/** looks：写好的长相；persona：没写长相时拿来整理的人设；me：同框的用户。 */
export function buildDrawRequest(settings, { desc, place = 'chat', name = '', looks = '', persona = '', me = '', userName = '' }) {
    return buildTask(settings, 'draw', {
        source: () => ['【这张照片】' + desc, '【用在哪】' + (PLACES[place] ?? PLACES.chat), name && '【谁拍的、谁发的】' + name,
            looks ? `【${name}的长相】${looks}` : persona && `【${name}的人设，只看长相】${persona}`,
            me && TOGETHER.test(desc) && `【${userName || '用户'}的人设，只看长相】${me}`].filter(Boolean).join('\n'),
        task: tpl => tpl('draw_task') + (looks || !persona ? '' : '\n\n' + tpl('draw_looks')),
    }, { charName: name, userName });
}

/** 不该画的词直接去掉，只留日常能看的。 */
export const decent = text => String(text ?? '').split(/[,，]/).map(part => part.trim()).filter(part => part && !LEWD.test(part)).join(', ');

export function parseDrawReply(raw) {
    const found = { size: 'tall', scene: '', people: [], looks: '' };
    for (const { keyword, body } of tokenize(liveBody(stripThinking(raw)).replace(/^\s*(?=(?:尺寸|画面|人物|长相)\s*[：:])/gm, ''), 'draw')) {
        const value = String(body ?? '').trim();
        if (!value || isBlankNote(value)) continue;
        if (keyword === '尺寸') found.size = SIZE.find(([word]) => word.test(value))?.[1] ?? found.size;
        else if (keyword === '画面') found.scene ||= decent(value);
        else if (keyword === '人物' && found.people.length < 4) { const person = decent(value); if (person) found.people.push(person); }
        else if (keyword === '长相') found.looks ||= decent(value).slice(0, 600);
    }
    return found.scene ? found : null;
}
