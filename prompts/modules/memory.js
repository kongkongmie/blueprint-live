// 记忆：关于用户、关系和旧事，各自怎么交代给角色。
export default {
    module: 'memory', title: '记忆与知情',
    templates: {
        cast: {
            name: '人物总览', stage: '私聊 / 群聊 / 线下模式', purpose: '每人一两句，认得出名字是谁。', variables: ['content'],
            text: '【人物总览】\n{{content}}',
        },
        with_user: {
            name: '对我的关系与经历', stage: '私聊 / 线下模式', purpose: '这个开局里 TA 和用户的关系、已经发生过的事，照抄原文。', variables: ['content'],
            text: '【和<user>的关系与经历】\n{{content}}',
        },
        member_private: {
            name: '群成员和我的私聊', stage: '群聊', purpose: '成员各自和用户私下聊过什么，每人一两句。', variables: ['name', 'content'],
            text: '【{{name}}和用户私下聊过，只有他们两个知道】{{content}}',
        },
        known_scope: {
            name: '各人知道什么', stage: '私聊 / 群聊', purpose: '资料里不在场的事，别说漏嘴。', variables: [],
            text: '资料里有些事，说话的人并不在场，或标了「只有某某知道」。人物只能说自己知道的事；不知道的，不提、不暗示，也不表现得像知道。',
        },
        if_setting: {
            name: 'IF 设定', stage: '私聊 / 群聊 / 线下模式 / 动态 / 日程 / 查手机', purpose: '这个开局和原设定不一样的地方，放在档案最后。', variables: ['content'],
            text: '【IF 设定】和前面冲突时，以这里为准：\n{{content}}',
        },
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
                '格式必须严格遵照如下要求：',
                '【小本本】',
                '小本本+：分类｜重要度｜主题：内容（新增或更新）',
                '小本本-：分类｜重要度｜主题：内容（<user>说不算数了才划掉）',
                '重要度 1 到 5，5 最重要。内容一般不超过 20 字。分类优先用{{categories}}。同一件事沿用原分类和主题。',
                '{{setvar::小本本::【小本本】\n（可选）}}',
            ].join('\n'),
        },
    },
};
