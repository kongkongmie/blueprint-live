import { assembleRequest } from '../memory/request.js';

// 每个字段独立限长。折掉标签、控制字、双向覆盖、宏、伪造的协议头和换行，再序列化为单行数据。
export function excerpt(value, limit) {
    return String(value ?? '').slice(0,limit * 4).normalize('NFKC')
        .replace(/<[^>]*>|\{\{[^}]*\}\}|\[(?:LOAD|INST|SYSTEM)[^\]]*\]/gi,' ')
        .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>{}【】]/gu,' ').replace(/\s+/g,' ').trim().slice(0,limit);
}
export function commentRequest(settings,contact,post,comments,replyTo) {
    const card = post.card;
    const source = {
        附言: excerpt(post.note,180),
        内容: card.messages ? card.messages.slice(0,12).map(m => [excerpt(card.people?.[m.who]?.name ?? m.speaker,40),excerpt(m.text,160)]) :
            [excerpt(card.author?.name ?? card.author,40),excerpt(card.text,1000),excerpt(card.images?.slice(0,9).map(i=>i.text).join("、") ?? card.imageDescription,200)],
        回复对象: excerpt(comments.find(c => replyTo && c.id === replyTo)?.text,240),
        评论: comments.slice(0,6).map(c => [excerpt(c.role || c.author?.nickname || (typeof c.author==="string" ? c.author : ""),40),excerpt(c.text,120)]),
    };
    return assembleRequest(settings,'plaza',{
        source: tpl => tpl('plaza_source',{ content: [contact.personaCard,contact.chatVoice].filter(Boolean).join('\n').slice(0,1800) }),
        task: tpl => tpl('plaza_task'),
        input: tpl => tpl('plaza_input',{ content: JSON.stringify(source) }),
    },{ charName:contact.name });
}
