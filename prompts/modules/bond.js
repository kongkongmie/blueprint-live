export default {
    module: 'bond', title: '好友关系',
    templates: {
        bond_chat: {
            name: '私聊 · 删除或拉黑', stage: '私聊', purpose: '真闹翻时才改变好友关系。', variables: [],
            text: [
                '真和<user>闹翻、决定断开联系时，才在私聊块末尾选写一项。平时省略，撒娇或威胁时也省略。',
                '删除好友',
                '拉黑：3天',
                '拉黑时间可换成「12小时」或「不消气」。',
            ].join('\n'),
        },
        bond_plan: {
            name: '好友断开后的计划', stage: '好友关系', purpose: '一次写好之后的动作。', variables: ['charName', 'relationship', 'letterOption'],
            text: [
                '## 好友计划',
                '{{relationship}}普通消息发不出去。按「{{charName}}」的性格想想，接下来是等一等，还是有件事想说清？',
                '格式必须严格遵照如下要求：',
                '【好友计划】',
                '选一到三行，按距现在多久写。按关系说明选择行动。申请最多三条留言。',
                '6小时后 好友申请：能听我说完吗｜我等你回话',
                '2天后 来找你：旧书店收银台旁｜把借走的书放在柜台上',
                '来访只在非见不可时用。到点直接见面，<user>无法提前拦下。选对方可能在的地点，写到场后的第一个举动。',
                '{{letterOption}}',
                '{{setvar::好友计划::【好友计划】\n（可选）}}',
            ].join('\n'),
        },
        bond_plan_required: {
            name: '计划 · 必须主动联系', stage: '好友关系', purpose: '沉默后重试时要求一次主动联系。', variables: [],
            text: '至少安排一次主动联系。即使角色不肯示好，也按其性格写一句真实的留言或一个到场举动。',
        },
        bond_plan_phone_only: {
            name: '计划 · 仅手机', stage: '好友关系', purpose: '只允许手机联络。', variables: [],
            text: '主动联系只用一行带留言的好友申请。',
        },
        bond_plan_encounters_only: {
            name: '计划 · 仅偶遇', stage: '好友关系', purpose: '补齐剩余偶遇。', variables: [],
            text: '主动联系已安排。只交偶遇，不再安排主动联系。',
        },
        bond_plan_encounters: {
            name: '计划 · 偶遇安排', stage: '好友关系', purpose: '另写碰巧相遇的场景。', variables: ['count'],
            text: '主动联系以外，另写 {{count}} 行偶遇。选两人在各自生活里可能经过的地方，写角色原本要做什么。格式：5天后 偶遇：地点｜角色原本在做的事。',
        },
        bond_plan_letter: {
            name: '计划 · 寄信选项', stage: '好友关系', purpose: '可以寄信时提供动作示例。', variables: [],
            text: '3天后 寄信：信文（写在同一行）',
        },
        bond_plan_declined: {
            name: '计划 · 刚被拒绝', stage: '好友关系', purpose: '申请被拒后再写一次计划时补在关系后面。', variables: [],
            text: '<user>刚刚拒绝了 TA 的好友申请。',
        },
        bond_relationship: {
            name: '好友关系 · 双向状态', stage: '好友关系', purpose: '交代两个方向的好友状态。', variables: ['mine', 'theirs'],
            text: '<user>对角色：{{mine}}；角色对<user>：{{theirs}}。ok 是好友，deleted 是已删除，blocked 是已拉黑。',
        },
        bond_answer: {
            name: '回应好友申请', stage: '好友关系', purpose: '按角色的意愿决定是否接受申请。', variables: ['charName'],
            text: [
                '## 申请答复',
                '<user>发来好友申请。先看最新信号里的留言。',
                '「{{charName}}」自己选一项。通过后可另起一行发消息。',
                '格式必须严格遵照如下要求：',
                '【申请答复】',
                '通过',
                '拒绝：我现在还不想重新联系。',
                '不理',
                '{{setvar::申请答复::【申请答复】\n（决定）}}',
            ].join('\n'),
        },
        bond_context: {
            name: '当前好友关系与和解', stage: '见面 / 寄信 / 正文', purpose: '交代方向，见面或读信后允许和解。', variables: ['relationship'],
            text: [
                '当前手机关系：{{relationship}}。',
                '见面或读信后，TA 真心决定解除自己对<user>的拉黑，或加回自己删掉的<user>时，单独一行选写一项：',
                '移出黑名单',
                '加回好友',
            ].join('\n'),
        },
        bond_visit_open: {
            name: '来找你 · 对戏开场', stage: '对戏第一段', purpose: '角色到场后先行动或开口。', variables: ['charName', 'place', 'intent'],
            text: '「{{charName}}」为「{{intent}}」来到「{{place}}」，此刻已出现在<user>面前。沿用对戏的格式，由「{{charName}}」的动作或台词起笔。',
        },
        bond_encounter_open: {
            name: '偶遇 · 对戏开场', stage: '对戏第一段', purpose: '在日常活动中碰巧见面。', variables: ['charName', 'place', 'intent'],
            text: '「{{charName}}」在「{{place}}」正忙着「{{intent}}」，碰巧看见<user>。按对戏格式从角色当下的动作或台词起笔，留给<user>决定如何回应。',
        },
        bond_story: {
            name: '正文 · 手机关系注释', stage: '同层正文', purpose: '记下角色对用户的关系变化。', variables: [],
            text: [
                '正文中角色对<user>的手机关系确实改变时，用下面的不可见注释单独占一行。本名用正文中的本名，最后一项选「拉黑」「删除」或「恢复」。',
                '<!--手机关系｜林某｜拉黑-->',
            ].join('\n'),
        },
        bond_floor_disconnected: {
            name: '同层 · 好友断开后', stage: '私聊', purpose: '在同层轮次中安排联系或来访。', variables: [],
            text: '## 断开联系\n好友关系已断开。普通消息送不到。可留空或选一行。\n格式必须严格遵照如下要求：\n【断开联系】\n好友申请：留言一｜留言二\n来找你：地点｜到场后的第一个举动\n{{setvar::断开联系::【断开联系】\n（可选）}}',
        },
        bond_floor_visit_guide: {
            name: '同层 · 来访续写', stage: '同层正文', purpose: '通过正文发送通道续写，由近况给出本轮来访。', variables: [],
            text: '（接着写正文。）',
        },
        bond_story_request: {
            name: '正文 · 角色发好友申请', stage: '同层正文', purpose: '用户已断开关系时，允许角色主动申请。', variables: [],
            text: '如果 TA 此刻真的拿起手机向<user>发好友申请，单独写一行不可见注释：<!--手机关系｜林某｜申请：留言一｜留言二-->。用 TA 的正文姓名，可省留言，最多三条。TA 不想发就省略。',
        },
    },
};
