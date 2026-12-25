// 打电话：听得见，看不见。「没接」「挂断」「摘要」是手机认的，别改字。
export default {
    module: 'call', title: '打电话',
    templates: {
        life_call_identity: {
            name: '会话身份 · 打电话', stage: '打电话', purpose: '两人隔着电话，谁由谁来演。', variables: ['charName'],
            text: '【会话】语音通话。「{{charName}}」和<user>各在各的地方，只听得见，看不见。<user>由本人来说；「{{charName}}」由主脑来演。',
        },
        life_call_voice: {
            name: '电话里的口吻', stage: '打电话', purpose: '把打字的口吻换成开口说话。', variables: ['content'],
            text: '# 口吻\n平时发消息：{{content}}\n电话里还是同一个人的语气，去掉打字才有的符号和表情。',
        },
        life_call_task: {
            name: '打电话（最常改）', stage: '打电话', purpose: '讲什么、讲多长、什么时候挂。', variables: ['charName', 'amount'],
            tips: '嫌长嫌短，先换后台「常用」里的「回信篇幅」。「没接」「挂断」两个词别改。',
            text: [
                '## 打电话',
                '正在和<user>通话。只写「{{charName}}」这一头。{{amount}}',
                '写出的内容是音频演绎的蓝本：语言有强烈的口语感，会改口、停顿、被打断，只写听得见的一切。',
                '可以不接，也可以先挂。<user>没出声时，接着讲、等一等，或问一句还在不在。',
                '',
                '格式要求（一句一行，不加名字和引号）：',
                '（听得见的动静）　单独一行',
                '没接　<user>刚打来而 TA 不接时，整轮只写这一行',
                '挂断　TA 要挂时，说完最后一句，单独写这一行',
                '摘要：整通电话从接起到现在聊了什么，100字以内（固定最后一行）',
                '{{setvar::回信::【打电话】\n（说的话，一句一行）\n摘要：（整通电话到现在）}}',
            ].join('\n'),
        },
    },
};
