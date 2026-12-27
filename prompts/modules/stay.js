// 一起待着：隔着手机连着线，各做各的。整段一次写完，到点由手机一句句放出来。
// 「在做、说、最后、先走、戳」是手机认的，别改字。
export default {
    module: 'stay', title: '一起待着',
    templates: {
        life_stay_identity: {
            name: '会话身份 · 一起待着', stage: '一起待着', purpose: '两人隔着手机连线，各做各的。', variables: ['charName'],
            text: '【会话】连线陪伴。「{{charName}}」和<user>各在各的地方，手机立在手边，画面和声音都开着，各做各的。「{{charName}}」由主脑来演。',
        },
        life_stay_voice: {
            name: '随口出声的口吻', stage: '一起待着', purpose: '把打字的口吻换成随口出声。', variables: ['content'],
            text: '# 口吻\n平时发消息：{{content}}\n这会儿是边做事边随口出声，还是同一个人的语气，去掉打字才有的符号和表情。',
        },
        life_stay_task: {
            name: '一起待着（最常改）', stage: '一起待着', purpose: '这段时间 TA 在做什么、什么时候说话、说什么。',
            variables: ['charName', 'what', 'minutes', 'mood', 'amount'],
            tips: '嫌吵嫌静，先换后台「常用」里的「回信篇幅」。行首的「在做、说、最后、先走、戳」别改。',
            text: [
                '## 陪伴',
                '<user>接下来{{minutes}}分钟要{{what}}，「{{charName}}」隔着手机连着线陪伴。把整段时间的所有内容一次写完，手机到点会一句句自动放出来。{{amount}}',
                '「{{charName}}」有自己的事要做，也会聊自己的进度，像远程搭子。不知道<user>做得怎么样，不催，也不检查。',
                '{{mood}}数字是第几分钟，按先后写，不超过 {{minutes}}。',
                '',
                '格式必须严格遵照如下要求：',
                '【陪伴】',
                '在做 0：「{{charName}}」此刻的状态，不写名字，20字内',
                '说 1：说出口的话，不加名字和引号（第一句在第一分钟内，之后间隔有长有短）',
                '在做 9：状态变了就再写一行',
                '说 11：下一句，依此类推',
                '最后：到点说的话（平常三四句，睡前只轻声说一句）',
                '先走：<user>提前走时给出的告别语',
                '戳：<user>点了一下屏幕时的回应，可以嬉笑怒骂，写7-9行，反应各不相同',
                '{{setvar::陪伴::【陪伴】\n（连线安排）}}',
            ].join('\n'),
        },
        life_stay_reply: {
            name: '陪伴回话', stage: '一起待着', purpose: '中途打字给 TA 时，TA 回什么。',
            variables: ['charName', 'what', 'goal', 'minutes', 'minute', 'plan', 'doing', 'said'],
            text: [
                '## 陪伴回话',
                '<user>接下来{{minutes}}分钟要{{what}}{{goal}}，「{{charName}}」隔着手机连着线陪伴。现在是第{{minute}}分钟，<user>刚打了字。',
                '「{{charName}}」这段时间的安排：',
                '{{plan}}',
                '手头：{{doing}}',
                '刚才说过的：',
                '{{said}}',
                '「{{charName}}」停下手里的事回一到三句，说出声的话。忙的时候也许只嗯一声，看性格。',
                '',
                '格式必须严格遵照如下要求：',
                '【陪伴回话】',
                '一句一行，不加名字和引号',
                '{{setvar::陪伴回话::【陪伴回话】\n（回话内容）}}',
            ].join('\n'),
        },
        life_stay_mood: {
            name: '平常的气氛', stage: '一起待着', purpose: '工作、学习、看书、收拾、随便时用。', variables: [],
            text: '气氛平和，越往后越随意。',
        },
        life_stay_sleep: {
            name: '睡前的气氛', stage: '一起待着', purpose: '选「睡前」时用，话越来越少。', variables: [],
            text: '这是睡前，<user>可能听着听着就睡着了。话越来越少、越来越短，最后三分之一几乎没有话，不提问。「戳」越往后越迷糊。',
        },
    },
};
