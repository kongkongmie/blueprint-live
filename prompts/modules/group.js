// 群聊：一次写好几个人。
export default {
    module: 'group', title: '群聊',
    templates: {
        identity_head_group: {
            name: '会话身份', stage: '群聊', purpose: '说清这是群聊、谁在说话。', variables: ['charName'],
            text: '【会话】手机群聊，<user>也在群里。记录里各人署各人的名字。',
        },
        identity_head_group_quiet: {
            name: '会话身份（用户不在群里）', stage: '群聊', purpose: '群里没有用户时，代替上面那一句。', variables: [],
            text: '【会话】手机群聊，<user>不在这个群里，群里说的话<user>看不到。记录里各人署各人的名字。',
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
        group_quiet_task: {
            name: '没有用户的群聊', stage: '群聊', purpose: '成员自行聊天，接续原话题。', variables: ['groupName', 'roster', 'amount'],
            text: '## {{groupName}}的群聊\n扮演成员。{{amount}}群里没有用户，也没有观众。聊自己的事情，可以聊用户；有人潜水，有人接话，像真正的群聊。接着已有话题，不重复。\n成员：\n{{roster}}\n格式：每条消息以成员名和冒号开头。'
        },
        group_quiet_input: { name: '群聊继续', stage: '群聊', purpose: '没有用户发言时的请求收尾。', variables: [], text: '接着写群聊中接下来发生的消息。' },
        peek_group_alarm: { name: '群里起疑', stage: '群聊', purpose: '发现未读异常。', variables: ['name'], text: '{{name}}发现消息已读但自己还没打开，可能问一句，不知道是谁看过。' },
        peek_group_ask: { name: '之后的私聊', stage: '群聊', purpose: '发现异常后的一次询问。', variables: ['groupName'], text: '之前「{{groupName}}」里出现了未读异常，提不提看你的性格。不能肯定是谁看过。' },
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
