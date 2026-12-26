// 记忆：关于用户、关系和旧事，各自怎么交代给角色。
export default {
    module: 'memory', title: '记忆与知情',
    templates: {
        user_persona: {
            name: '我的人设（TA 未必知道）', stage: '私聊 / 群聊 / 线下模式', purpose: '给叙述者看的用户背景，防止角色一开口就全知道。', variables: ['content'],
            tips: '想让 TA 本来就认识你，把信息写进「TA 知道的我」。',
            text: '【<user>的背景 · 仅主脑可见】角色没听说、没见过的，不在话里点破。\n{{content}}',
        },
        relation_now: {
            name: '目前的关系', stage: '私聊 / 线下模式 / 主脑', purpose: '双方此刻走到哪一步。', variables: ['content'],
            tips: '称呼、亲疏跑偏时先改联系人里的「目前关系」，再动这里。',
            text: '【目前的关系】{{content}}\n称呼、亲疏和分寸以此为准。',
        },
        c_knows_u: {
            name: 'TA 知道的我', stage: '私聊 / 线下模式 / 主脑', purpose: '角色已经知道的用户信息。', variables: ['content'],
            text: '【TA 已经知道的<user>】\n{{content}}',
        },
        notebook_recall: {
            name: '小本本', stage: '私聊 / 线下模式 / 主脑', purpose: 'TA 记着的关于用户的事，默认整本都带。', variables: ['content'],
            text: '【小本本】{{charName}}记着的<user>的事，心里有数就好，不逐条复述。\n{{content}}',
        },
        notebook_rules: {
            name: '小本本 · 怎么记', stage: '私聊 / 小结 / 主脑', purpose: '用户说出值得长期记住的新事时，顺手记一条；不算数了就划掉。', variables: ['categories'],
            tips: '记得太碎：在「重要消息」后面写明只记哪几样。写得太长：把字数改小。「小本本+」「小本本-」和｜是程序认的，别改；其余随便改。',
            text: [
                '## 小本本',
                '小本本是角色关心<user>的直接体现。只记录<user>亲口说过的重要消息，如喜好、忌讳、身体、家人、日程、重要的日子；猜测和角色自己的事不记。',
                '',
                '格式要求：',
                '小本本+：喜好｜3｜咖啡：只喝冰美式',
                '小本本-：家人朋友｜4｜小林：和小林是朋友',
                '+ 是记上或更新，- 是<user>说不算数了，划掉。依次是分类、重要度（1 到 5，5 最重要）、主题和内容。一件一行，内容一般不超过 20 字。分类优先用{{categories}}。同一件事沿用原来的分类和主题。',
                '{{setvar::小本本::【小本本】\n小本本+：（没有新事就省略这一块）}}',
            ].join('\n'),
        },
    },
};
