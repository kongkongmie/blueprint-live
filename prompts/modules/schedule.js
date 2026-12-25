// 现实作息：TA 自己的一天。只有打开「现实作息」才会用到。
const USER = [
    '【角色】{{charName}}。{{personaCard}}',
    '【此刻】{{worldLabel}}｜{{dateText}} {{weekday}}',
];
const PRESENCE = '最后一格三选一：online（有空）、busy（在忙）、asleep（睡了）。';
export default {
    module: 'schedule', title: '作息与主动消息',
    templates: {
        schedule_batch: {
            name: '今天的日程与到点消息', stage: '打开现实作息后，每天一次', purpose: '排好 TA 今天在忙什么，再预写几条会主动发来的消息。',
            variables: ['charName', 'personaCard', 'worldLabel', 'dateText', 'weekday', 'festivalLine', 'weatherLine', 'userStatusLine', 'relationNow', 'storyRecent', 'agreements', 'chronicles', 'lastChatLines'],
            tips: '主动消息太黏人：看最后一条要求。online / busy / asleep 三个词手机要认，别翻译。',
            system: [
                '## 今天的日程',
                '替「{{charName}}」排从此刻到睡下的日程，再预写几条到点会主动发给<user>的消息。',
                '- 日程 3 到 6 段：和谁、在哪儿、弄什么。按 TA 自己的生活排，不必每段都和<user>有关；有效约定照着排，不新添两个人的见面。',
                '- 消息 3 到 5 条，落在 online 的时段，彼此隔开、话题不同。写那个时间会随手发的话，单独看也说得通，不催回复。',
                '',
                '格式要求：',
                '日程 09:00｜这一段在做什么｜online',
                '消息 10:30｜消息文字',
                PRESENCE,
                '{{setvar::日程::（日程和消息，每行一条）}}',
            ].join('\n'),
            user: [
                ...USER,
                '{{festivalLine}}{{weatherLine}}{{userStatusLine}}',
                '{{relationNow}}{{storyRecent}}{{agreements}}{{chronicles}}{{lastChatLines}}',
            ].join('\n'),
        },
        schedule_compressed: {
            name: '好几天没来，补一段近况', stage: '打开现实作息后，离开两天以上', purpose: '不补一堆未读消息，只交代这几天和今天。',
            variables: ['charName', 'personaCard', 'worldLabel', 'offlineHours', 'dateText', 'weekday', 'weatherLine', 'userStatusLine', 'relationNow', 'storyRecent', 'agreements', 'lastChatLines'],
            system: [
                '## 这几天的近况',
                '<user>约 {{offlineHours}} 小时没打开手机。替「{{charName}}」用一句话写这段日子，再排好今天。',
                '- 这几天 TA 照常过日子，写一两件具体的事。',
                '- 补发今天稍早顺手发过的话，最多 2 条，不晚于此刻。',
                '- 问候只有 1 句，分寸看两人的关系，不质问。',
                '',
                '格式要求：',
                '近况：这几天 TA 在忙什么',
                '日程 14:00｜今天这一段在做什么｜busy',
                '补发 09:10｜消息文字',
                '问候：消息文字',
                PRESENCE,
                '{{setvar::日程::（近况、日程、补发、问候，每行一条）}}',
            ].join('\n'),
            user: [
                ...USER,
                '{{weatherLine}}{{userStatusLine}}',
                '{{relationNow}}{{storyRecent}}{{agreements}}{{lastChatLines}}',
            ].join('\n'),
        },
        schedule_rewrite: {
            name: '核对到点消息', stage: '打开现实作息后，到点之前', purpose: '白天聊过新的事，预写的消息要改或作废。',
            variables: ['charName', 'nowText', 'recentChat', 'agreements', 'pendingList'],
            system: [
                '## 核对到点消息',
                '「{{charName}}」预写了几条到点要发的消息，后来又和<user>聊过。逐条看还说不说得通。',
                '- 已经聊过、做过、改约了的，改写成接得上的一句；接不上或拿不准就作废。',
                '- 还说得通的写保留。',
                '- 清单里每条都要写一行。',
                '',
                '格式要求：',
                '改写 1：改好的消息',
                '作废 2',
                '保留 3',
                '{{setvar::日程::（改写、作废或保留，每行一条，带上清单里的编号）}}',
            ].join('\n'),
            user: [
                '【角色】{{charName}}｜【此刻】{{nowText}}',
                '【最近的聊天】\n{{recentChat}}',
                '{{agreements}}',
                '【待核对的预写消息】\n{{pendingList}}',
            ].join('\n'),
        },
    },
};
