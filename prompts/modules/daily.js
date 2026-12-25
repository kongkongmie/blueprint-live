// 主屏每日两张卡：主脑挑的新闻或小知识、一位联系人没说出口的心里话。每天头一回打开主屏时写。
// 「来源」「标题」是手机认的，别改字。
export default {
    module: 'daily', title: '主屏每日卡片',
    templates: {
        daily_identity: {
            name: '会话身份 · 每日一读', stage: '每日一读', purpose: '主脑在写什么、写给谁看。', variables: [],
            text: '【这会儿】<user>的手机主屏有一张小卡片，主脑每天往上放一条东西：一则新闻，或一个小知识。<user>打开手机就看得到。',
        },
        daily_past: {
            name: '前几天放过的', stage: '每日一读（前几天写过才发）', purpose: '免得题材撞车。', variables: ['content'],
            text: '【前几天放过的】换个题材。\n{{content}}',
        },
        daily_task: {
            name: '每日一读（最常改）', stage: '每日一读', purpose: '挑什么、写多长、什么语气。', variables: [],
            tips: '想固定看某一类，在第一句后面写明，比如「只讲天文和旧书」。',
            text: [
                '## 每日一读',
                '挑一条<user>可能会喜欢的，写成卡片。新闻、小知识、小科普、历史上的今天都可以。',
                '新闻从「今天能看到的新闻」里选，只写标题和简介里有的；拿不准的年份、数字、人名不写。',
                '',
                '格式要求：',
                '来源：F2（选了哪条新闻就写它的编号；其他写「无」）',
                '标题：十五字以内',
                '正文两段，150-300字，一段占一行，不加列表和表情符号。',
                '{{setvar::回信::【每日一读】\n来源：（编号或「无」）\n标题：…\n（正文，一段一行）}}',
            ].join('\n'),
        },
        daily_page: {
            name: '今天能看到的新闻', stage: '每日一读', purpose: '把日期和真实条目交给主脑。没同意联网时只有日期。', variables: ['date', 'content'],
            text: '（今天是 {{date}}。）\n今天能看到的新闻：\n{{content}}',
        },
        daily_told: {
            name: '今天那条写了什么', stage: '和主脑聊天（当天写过才发）', purpose: '让主脑记得自己今天放了哪条，聊起来接得上。', variables: ['content'],
            text: '【主脑今天放在<user>主屏上的】<user>看得见，提起时就接着说。\n{{content}}',
        },
        heart_identity: {
            name: '会话身份 · 心声卡片', stage: '心声卡片', purpose: '写的是谁、谁也听不见。', variables: ['charName'],
            text: '【会话】「{{charName}}」这会儿一个人待着，没在和<user>说话。下面写的是「{{charName}}」心里的话，「{{charName}}」不知道会被看见。',
        },
        heart_voice: {
            name: '心里话的口吻', stage: '心声卡片', purpose: '把打字的口吻换成心里想的。', variables: ['content'],
            text: '# 口吻\n平时发消息：{{content}}\n心里想的还是同一个人，不用打字的符号和表情，也不用顾着对方。',
        },
        heart_task: {
            name: '心声卡片（最常改）', stage: '心声卡片', purpose: '写什么、写多长。', variables: ['charName'],
            tips: '想更甜或更克制，加一句说明；嫌长嫌短，改字数。心声只给你看，不会进任何一次请求。',
            text: [
                '## 心声卡片',
                '写「{{charName}}」的一份不会外露的心声，第一人称，真实细腻。60-200字。',
                '',
                '格式要求：',
                '直接写心里话，一到两段，不写名字、标题、引号和括号动作。',
                '{{setvar::回信::【心声卡片】\n（心里话，一段一行）}}',
            ].join('\n'),
        },
    },
};
