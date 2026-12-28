// 查手机。进门写一次「这部手机现在的样子」，之后点开哪个 App 才写哪个，旧内容留着，只添新的。
// 行首的词（来由、惦记、草稿、续写、划掉……）、「## 会话名」和｜是手机认的，别改；数量和内容随意改。
const form = (name, lines) => ({
    name: '版式 · ' + name, stage: '查手机', purpose: `「${name}」这类 App 每行怎么写、写多少。`, variables: [],
    text: lines.join('\n'),
});
const app = (name, text) => ({
    name: 'App · ' + name, stage: '查手机', purpose: `「${name}」里放什么。`, variables: [], text,
});
export default {
    module: 'peek', title: '查手机',
    templates: {
        peek_phone: {
            name: '拿到 TA 的手机（最常改）', stage: '查手机', purpose: '进门那一次：手机怎么到你手上、几条通知、TA 最近惦记什么。', variables: ['charName', 'stop', 'first'],
            tips: '想看更劲爆或更日常的，在第一段加一句。行首的词别改。',
            text: [
                '## 手机内容',
                '「{{charName}}」的手机这会儿到了<user>手里，写它现在的样子。这部手机用了很久，里面是 TA 自己的生活，不全和<user>有关。',
                '从档案里挑件真事，想想 TA 会为它查什么、记什么。没心事就写平常的一天，不编造大事。',
                '手机停在：{{stop}}',
                '',
                '格式必须严格遵照如下要求：',
                '【手机内容】',
                '来由：手机怎么到<user>手里的，一句话，接得上两人此刻的场景；人不在一处，就写成 TA 在<user>的旧平板上登录过，忘了退',
                '壁纸：画面，二十字以内',
                '备注：TA 给<user>存的名字',
                '惦记：TA 最近私下放在心上的一件小事，一两句',
                '草稿：写给<user>、打了一半没发的话（没有就省略）',
                '停在：App 名｜屏幕上正开着什么，一句话',
                '通知：App 名｜谁｜内容｜时间（三到五行，来自不同的人）',
                '{{first}}',
                '{{setvar::手机内容::【手机内容】\n（本次查看的内容）}}',
            ].join('\n'),
        },
        peek_first: {
            name: '第一次拿到时多写两样', stage: '查手机（只有第一次）', purpose: '定下 TA 常联系的人和只有 TA 才会装的 App，以后不变。', variables: [],
            text: [
                '常联系：名字｜是 TA 的谁｜TA 存的备注（五六行，有家里人、有工作上的）',
                '专属：App 名｜版式｜里面记什么（一两行，只有 TA 这样的人才会装；版式从 条目、便笺、照片、时间线 里选一个）',
            ].join('\n'),
        },
        peek_spots: {
            name: '手机停在哪', stage: '查手机', purpose: '一行一个。每次挑一个最近没用过的，免得回回一样。', variables: [],
            tips: '随便增删，至少留六行才不容易重复。',
            text: [
                '微信，和<user>的聊天，话写了一半',
                '相册，某一张照片正放大着',
                '浏览器，一页没看完的东西',
                '备忘录，刚记下的一条',
                '微信，和别人的聊天，TA 还没想好怎么回',
                '一首歌单曲循环，已经放了很久',
                '一个还没付款的订单',
                '一段暂停在半路的视频',
                '一个定了又关掉的闹钟',
                '地图，一个搜过却没去的地方',
                '一个拨出去又马上挂断的电话',
            ].join('\n'),
        },
        peek_open: {
            name: '点开一个 App（最常改）', stage: '查手机', purpose: '点开哪个就写哪个，已有的不重写。', variables: ['charName', 'appName', 'about', 'form'],
            tips: '每类 App 写多少条，去下面各版式改。',
            text: [
                '## 手机内容',
                '写「{{charName}}」手机里「{{appName}}」的内容。{{about}}',
                '已有的都还在，只写之后新添的，和档案、手机此刻对得上。TA 惦记的事可以在这里留下一点痕迹，不点明；其余照常过日子。',
                '',
                '格式必须严格遵照如下要求：',
                '【手机内容】',
                '{{form}}',
                '一条新的都没有，就只写「没有新的」。',
                '{{setvar::手机内容::【手机内容】\n（本次查看的内容）}}',
            ].join('\n'),
        },
        peek_app_messages: app('微信', '写 TA 和别人的会话，对不同的人是不同的口气。<user>和 TA 的私聊由系统放进去，这里不写。'),
        peek_app_social: {
            name: 'App · 微信里有人找 TA', stage: '查手机（主脑不带）', purpose: '接在「微信」后面：再孤僻的人也有人找，也有人提到你。', variables: [],
            text: '再孤僻的人也有人找：工作群、房东、家里人、旧同学，TA 可以不回。'
                + '至少有一处别人提到<user>，或 TA 跟别人说起<user>；两人的关系别人不一定知道，不要写成人人都在议论。',
        },
        peek_app_notes: app('备忘录', '写给自己看的，想到什么记什么，有的只有半句。'),
        peek_app_secret: {
            name: 'App · 辱追备忘录', stage: '查手机（没关掉时）', purpose: '备忘录里藏起来的那一本：TA 偷偷写你。', variables: [],
            tips: '设置里关掉「TA 手机里有辱追备忘录」，这条和下面的版式就都不发。',
            text: [
                '备忘录里还藏着一本「辱追备忘录」，专写<user>，TA 以为没人会看见。',
                '开头是嫌弃、挑刺、数落<user>的毛病，写着写着露馅：<user>的小事记得太细，越骂越放不下。只写两人之间真有的事。',
                '轻重按 TA 的性格和两人的关系来：刻薄的骂得狠，温和的只嘴硬一两句，话少的只记几个字。TA 平时怎么说话，这里就怎么写。',
            ].join('\n'),
        },
        peek_app_browser: app('浏览器', '上次没搜到，这次会换哪几个词？也有随手点进来的。'),
        peek_app_album: app('相册', '拍的、存的、截的屏。连拍几次只留一张，留下的那张有什么特别？'),
        peek_form_messages: form('对话', [
            '## 会话名｜未读 2（没有未读就只写会话名）',
            '说话人：内容',
            '（三到五个会话，每个四到十句，TA 自己说的话写 TA 的名字；已有的会话有新消息，用原来的会话名接着写）',
        ]),
        peek_form_list: form('条目', ['内容｜补充说明｜时间', '（六到十行，新的在前；补充说明没有就空着）']),
        peek_form_notes: form('便笺', [
            '标题｜内容（新写三到五条，一条一行）',
            '续写 3：接在已有的第 3 条后面的话',
            '划掉 3',
            '（续写和划掉只用已有编号，按需写）',
        ]),
        peek_form_secret: {
            name: '版式 · 备忘录分两本', stage: '查手机（没关掉时）', purpose: '两本一次写完。「##」标题和行首的「辱追」是手机认的。', variables: ['form'],
            text: [
                '## 备忘录',
                '{{form}}',
                '## 辱追备忘录',
                '辱追｜标题｜内容（新写两三条，一条一行，每条一百字以内；续写和划掉同上，只用这一本的编号）',
                '（两个标题都要写）',
            ].join('\n'),
        },
        peek_form_photos: form('照片', ['画面描述｜时间｜隐藏', '（五到八行；第三格只给藏起来的写，最多两张）']),
        peek_form_timeline: form('时间线', ['时间｜做了什么｜在哪儿', '（五到八行，从早到晚；在哪儿可以空着）']),
        peek_base: {
            name: '这部手机的底子', stage: '查手机（第二次起）', purpose: '让手机一直是同一部：人、App、备注不变，惦记的事换着来。', variables: ['people', 'apps', 'remark', 'wallpaper', 'leads'],
            tips: '没有内容的那一行会自动省掉。',
            text: [
                '【这部手机】',
                'TA 常联系的人：{{people}}',
                'TA 的专属 App：{{apps}}',
                'TA 给<user>的备注：{{remark}}',
                '上次的壁纸：{{wallpaper}}',
                '前几回惦记过的，换一件：{{leads}}',
            ].join('\n'),
        },
        peek_now: {
            name: '手机此刻', stage: '查手机', purpose: '现在几点、停在哪、通知和惦记的事，让各个 App 对得上。', variables: ['clock', 'scene', 'lead', 'draft', 'stop', 'notices'],
            tips: '没有内容的那一行会自动省掉。',
            text: [
                '【手机此刻】',
                '时间：{{clock}}',
                '来由：{{scene}}',
                'TA 惦记着：{{lead}}',
                '写给<user>没发的：{{draft}}',
                '停在：{{stop}}',
                '通知：{{notices}}',
            ].join('\n'),
        },
        peek_content: {
            name: '这个 App 里已有的', stage: '查手机', purpose: '把旧内容连同编号交给模型，免得重写。', variables: ['appName', 'content'],
            text: '【「{{appName}}」里已有的】\n{{content}}',
        },
        peek_touched: {
            name: '你上次动过哪里', stage: '查手机（动过手之后）', purpose: '让 TA 在自己手机里回应你动过的地方。', variables: ['content'],
            text: '【<user>上次动过这部手机】{{content}}。TA 已经看见了，备注和备忘录里可以有 TA 的回应。',
        },
        peek_notice: {
            name: 'TA 发现你动过手机', stage: '查手机之后的下一次回信', purpose: '你动过手，TA 一定知道。怎么反应由 TA 决定。', variables: ['content'],
            text: '【刚发现】<user>动过 TA 的手机：{{content}}。提不提、什么态度，看 TA 的性格和两人的关系。只这一回，之后不反复提。',
        },
        peek_suspect: {
            name: 'TA 觉得有点不对劲', stage: '查手机之后的下一次回信', purpose: '你点开过别人发来的未读，红点没了。', variables: ['content'],
            text: '【有点不对劲】{{content}}发来的消息，TA 还没看就成了已读。TA 可能起疑，也可能没放在心上。',
        },
        peek_known: {
            name: '手机里确有的事', stage: '私聊（翻过手机之后几天）', purpose: '翻到的内容算数，你问起来 TA 接得上。', variables: ['lead', 'draft', 'content'],
            tips: '没有内容的那一行会自动省掉。',
            text: [
                '【TA 手机里确有的事】都算数，<user>问起来不能说没有；承不承认由 TA。不主动说破。',
                'TA 惦记着：{{lead}}',
                '写给<user>没发的：{{draft}}',
                '手机里有：{{content}}',
            ].join('\n'),
        },
    },
};
