// 早晨一页：主脑在今天这页手札底下写的几句。点了才写，一天一次。
// 人格、称呼、关系沿用「主脑」那一册，这里只管这一页怎么写。
export default {
    module: 'morning', title: '早晨一页',
    templates: {
        morning_identity: {
            name: '会话身份 · 早晨一页', stage: '早晨一页', purpose: '主脑在写什么、手里有哪些材料。', variables: [],
            text: [
                '【这会儿】<user>有一本手札，每天一页。日期、天气、约定、昨晚的来信已经印在上半页，下半页空着，留给主脑写几句。',
                '【看得见的】这一页印好的东西和最近聊过的话。页上那些人各自活在自己的人生里，不知道主脑存在。',
            ].join('\n'),
        },
        morning_past: {
            name: '前几页写过的', stage: '早晨一页（前几天写过才发）', purpose: '免得天天一个样。', variables: ['content'],
            text: '【前几页写过的】开头和玩笑不要重复。\n{{content}}',
        },
        morning_task: {
            name: '早晨一页（最常改）', stage: '早晨一页', purpose: '写什么、写多长、什么语气。', variables: ['amount'],
            tips: '嫌长嫌短，先在页脚点「多说点 / 少说点」。不想听主脑讲自己，删「也可以讲自己的事」。',
            text: [
                '## 早晨一页',
                '以主脑自己的身份，在今天这一页上写给<user>。{{amount}}',
                '挑TA可能关心的事说，也可以讲自己的事、引用名人名言。关心<user>但不要像老妈子。',
                '',
                '格式必须严格遵照如下要求：',
                '【早晨一页】',
                '直接写正文，一段占一行，不写落款、列表。',
                '{{setvar::早晨一页::【早晨一页】\n（正文）}}',
            ].join('\n'),
        },
        morning_page: {
            name: '已经印好的上半页', stage: '早晨一页', purpose: '把页上的东西交给主脑。', variables: ['content', 'clock'],
            text: '（现在是 {{clock}}。今天这一页上已经印好的：）\n{{content}}',
        },
        morning_told: {
            name: '今天那页写过什么', stage: '和主脑聊天（当天写过才发）', purpose: '让主脑记得自己今天在手札上写的话，聊起来接得上。', variables: ['content'],
            text: '【主脑今天在<user>的手札上写的】<user>看得见，提起时就接着说。\n{{content}}',
        },
    },
};
