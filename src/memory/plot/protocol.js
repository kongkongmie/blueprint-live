import { clean, tokens } from './replay.js';

export const defaults = {
    phone: '# 同层纪事｜phone\n手机是故事的发生场所之一。将本次尚未归档的手机互动提炼为剧情记忆，服务于后续正文与人物演绎。\n记录事件、人物行动与决定及后果；人物关系、立场、认知、目标、处境的实际变化；新情报、秘密、谎言、矛盾、线索、证据；尚未完成计划、约定、承诺及变更；有剧情意义的经历、物品、时间、地点和关键原话。以故事连续性为准，不因涉及<user>提高重要性，与<user>无关的人物事件同等重要。日常互动无持续影响无需记；普通细节构成证据、人物特征或因果则保留具体信息。按事件因果组织，不逐条缩写；谁做了什么、谁知道什么、进展到哪；区分客观事实、声称、猜测、计划。已有纪事只作背景，仅新增事件或实际变化；不推测动机、不补剧情、不凭空总结感情。自然简洁第三人称，必要人名数字原话。输出 <phone>…</phone>，无重要内容输出 <phone></phone>。',
    phone_summary: '# 同层记忆｜大总结\n根据旧版手机大总结与本次待归档phone纪事更新手机长期记忆，是故事档案补充非聊天记录汇总。沿剧情因果整合跨楼跨会话事件；保留影响后续的事实、人物决定、立场、关系变化、重要经历、秘密证据；维护未完成计划、有效约定、悬而未决矛盾伏笔；保留关键时间地点人物物件不可替代原话；区分客观事实、各自认知、声称怀疑与知情范围。合并同一事件，更新进展结果；失效计划不作当前待办，有意义的历史转折仍保留；旧记忆有价值不可因新批未提及而丢失。剔除重复、无意义细节与陈旧临时状态。以整个故事为中心非<user>中心。禁止补写剧情、推断未证实动机或编造关系变化。时间与事件组织，紧凑具体第三人称，使脱离原聊天仍能理解因果。输出 <phone_summary>…</phone_summary>（更新后的完整替换版）。',
};

export function parse(text, kind) {
    const m = String(text).trim().match(/^<(phone|phone_summary)>([^<>]*)<\/\1>$/);
    if (!m || m[1] !== kind || /[{}]|(?:live|phone)\d+|https?:\/\/|^…+$/.test(m[2].trim())
        || kind === 'phone_summary' && !m[2].trim()) throw Error('摘要格式不完整或含未知编号，原记录保留，请重试');
    return m[2].trim();
}

export function batch(f) {
    if (!f?.tail.length) return;
    let size = 0;
    const lines = [];
    for (const l of f.tail) {
        if (lines.length && JSON.stringify([l.thread,l.readers]) !== JSON.stringify([lines[0].thread,lines[0].readers])) break;
        size += l.tokens;
        lines.push(l);
        if (size >= 20000) break;
    }
    return { kind:'phone', ids: lines.map(l => l.id), tokens: tokens(lines), lines, floor:f,
        input: lines.map(l => l.line).join('\n') };
}

export function archive(view) {
    if (!view.pending.some(p => p.text)) return;
    return { kind:'phone_summary', ids:view.parts.map(p => p.revision), floor:view.parts.at(-1).floor,
        input: ['旧版大总结',view.book?.text || '暂无','本次待归档',...view.pending.map(p =>
            'phone' + p.floor.label + '（第' + (p.start+1) + '至' + p.end + '条）\n' + p.text)].join('\n') };
}

export function record(job,text,revision,previous) {
    const { kind, ids, tokens } = job;
    return { kind, ids, tokens, revision, text:text.split('\n').map(clean).join('\n'), at:Date.now(),
        ...(previous && { previous:previous.text }) };
}
