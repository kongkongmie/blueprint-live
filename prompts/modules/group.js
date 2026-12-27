// 群聊：一次写好几个人。
export default {
    module: 'group', title: '群聊',
    templates: {
        identity_head_group: {
            name: '会话身份', stage: '群聊', purpose: '说清这是群聊、谁在说话。', variables: ['charName'],
            text: '【会话】手机群聊，<user>也在群里。记录里各人署各人的名字。',
        },
        group_task: {
            name: '群聊（最常改）', stage: '群聊', purpose: '几个人一起接话。', variables: ['groupName', 'roster', 'amount'],
            tips: '群里人人都表态：在正文里加一句「只让两三个人开口」。',
            text: [
                '## {{groupName}}的群聊',
                '扮演「{{groupName}}」的成员们发言。{{amount}}',
                '成员之间自然聊天，每人有自己的口吻和社交圈，不必围绕<user>。有人认真答，有人只接朋友的玩笑，没话说的可以不出现。群消息所有人都看得见，注意社交边界。',
                '成员：',
                '{{roster}}',
                '',
                '格式必须严格遵照如下要求：',
                '【{{groupName}}的群聊】',
                '名字：内容（每条消息开头署名，照成员写）',
                '{{setvar::群聊::【{{groupName}}的群聊】\n（名字：内容）}}',
            ].join('\n'),
        },
        group_watch: {
            name: '看他们聊', stage: '群聊', purpose: '你没说话、点了「看他们聊」时，代替最新消息。', variables: [],
            text: '（<user>没说话，在看群。）成员们自己聊了起来。',
        },
        floor_group_rich: {
            name: '群里的表情与动作', stage: '群聊', purpose: '群里发表情、语音、分享时怎么带名字。', variables: ['stickers'],
            text: [
                '## 群里的动作',
                '动作也写在名字后面。同一笔钱只由一个人处理。',
                '可用表情：{{stickers}}',
            ].join('\n'),
        },
    },
};
