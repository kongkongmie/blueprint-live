// 记忆：关于用户、关系和旧事，各自怎么交代给角色。
export default {
    module: 'memory', title: '记忆与知情',
    templates: {
        user_persona: {
            name: '我的人设（TA 未必知道）', stage: '私聊 / 群聊 / 见面', purpose: '给叙述者看的用户背景，防止角色一开口就全知道。', variables: ['content'],
            tips: '想让 TA 本来就认识你，把信息写进「TA 知道的我」。',
            text: '【<user>的背景 · 仅主脑可见】角色没听说、没见过的，不在话里点破。\n{{content}}',
        },
        relation_now: {
            name: '目前的关系', stage: '私聊 / 见面 / 主脑', purpose: '双方此刻走到哪一步。', variables: ['content'],
            tips: '称呼、亲疏跑偏时先改联系人里的「目前关系」，再动这里。',
            text: '【目前的关系】{{content}}\n称呼、亲疏和分寸以此为准。',
        },
        c_knows_u: {
            name: 'TA 知道的我', stage: '私聊 / 见面 / 主脑', purpose: '角色已经知道的用户信息。', variables: ['content'],
            text: '【TA 已经知道的<user>】\n{{content}}',
        },
        notebook_recall: {
            name: '小本本 · 此刻想起', stage: '私聊 / 见面 / 主脑', purpose: '和眼前话题沾边的几条旧事。', variables: ['content'],
            text: '【此刻想起】和话题有关就用，无关就不提，不逐条复述。\n{{content}}',
        },
        notebook_rules: {
            name: '小本本 · 记下', stage: '私聊 / 小结 / 主脑', purpose: '用户说出值得长期记住的新事时，顺手记一条。', variables: ['categories'],
            tips: '记得太碎：把「以后还用得着」的例子收窄。',
            text: [
                '## 小本本',
                '<user>亲口说了以后还用得着的新事（喜好、忌讳、身体、家人、日程、重要的日子）就记，没有就省略。猜测和角色自己的事不记。',
                '格式要求：',
                '记下：喜好｜3｜咖啡：只喝冰美式',
                '依次是分类、重要度（1 到 5）、主题和一句话。一件一行。分类优先用{{categories}}。同一件事沿用原主题；<user>说不算数了，写「记下：分类｜作废：原主题」。',
                '{{setvar::记下::记下：（没有新事就省略）}}',
            ].join('\n'),
        },
    },
};
