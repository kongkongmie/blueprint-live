// 词条总表：所有请求都按这张表从上往下发，和酒馆预设的词条列表一个意思。
// 每行：编号、标题、分区、分组、role、模板、哪些场景有它。顺序就是发送顺序。
export const SCENES = Object.freeze({
    dm: '私聊', group: '群聊', brain: '主脑', morning: '早晨一页', daily: '每日一读', stage: '对戏', novel: '长文',
    call: '打电话', stay: '一起待着', letter: '回信', trip: '出门', diary: '交换日记', heart: '心声卡片',
    feed: '刷动态', peek: '查手机', schedule: '日程', summary: '小结', clean: '整理设定', weather: '剧情天气', draw: '生图', plaza: '广场评论',
});
const ALL = Object.keys(SCENES);
const MEET = ['stage', 'novel'];
const LINE = ['call', 'stay'];                 // 隔着手机连着
const PAPER = ['letter', 'trip', 'diary', 'heart']; // 一次写完，没有来回
const PAIR = [...MEET, ...LINE, ...PAPER];     // 和一位联系人的专门场景，共用一套资料
const CAST = ['dm', 'group', ...PAIR];
const NEAR = ['dm', 'brain', ...PAIR];
const BRAIN = ['brain', 'morning', 'daily'];
const TALK = ['dm', 'group', ...BRAIN, ...PAIR];
const TASKS = ALL.filter(scene => !TALK.includes(scene));

const row = (id, title, section, group, scenes, extra = {}) => ({ id, title, section, group, scenes, role: 'system', template: '', ...extra });
const catalog = [
    row('head_core', '墓碑工程｜Live 主脑', '头部', '头尾', ALL, { template: 'head_core', locked: true }),
    row('head_grant', '授权', '头部', '头尾', ALL, { template: 'head_grant', role: 'assistant' }),
    row('head_mission', '核心任务', '头部', '头尾', ALL, { template: 'head_mission' }),

    row('archive_open', '档案载入', '档案', '档案', ALL, { template: 'archive_open', split: true, always: true, pin: -1 }),
    row('identity', '会话身份', '档案', '档案', TALK, { template: {
        dm: 'identity_head_dm', group: 'identity_head_group', brain: 'brain_identity', morning: 'morning_identity', daily: 'daily_identity', heart: 'heart_identity',
        stage: 'life_stage_identity', novel: 'life_novel_identity', call: 'life_call_identity', stay: 'life_stay_identity',
        letter: 'mail_letter_identity', trip: 'mail_trip_identity', diary: 'diary_identity' } }),
    row('brain_names', '认人', '档案', '记忆 · 我和 TA', BRAIN, { template: 'brain_names' }),
    row('brain_owner', '见到创造者', '档案', '档案', BRAIN, { template: 'brain_owner' }),
    row('world', '世界观', '档案', '记忆 · 设定卡', CAST),
    row('relations', '关系图', '档案', '记忆 · 设定卡', CAST),
    row('cast', '人物总览', '档案', '记忆 · 设定卡', CAST, { template: 'cast' }),
    row('persona', '人设', '档案', '记忆 · 设定卡', CAST),
    row('with_user', '对我的关系与经历', '档案', '记忆 · 设定卡', NEAR.filter(scene => scene !== 'brain'), { template: 'with_user' }),
    row('history', '前情', '档案', '记忆 · 设定卡', CAST),
    row('extras', '补充设定 / 世界书', '档案', '记忆 · 设定卡', CAST),
    row('user_persona', '我的人设', '档案', '记忆 · 我和 TA', CAST, { template: 'user_persona' }),
    row('relation_now', '目前的关系', '档案', '记忆 · 我和 TA', [...NEAR, 'morning', 'daily'], { template: 'relation_now' }),
    row('c_knows_u', 'TA 知道的我', '档案', '记忆 · 我和 TA', [...NEAR, 'morning', 'daily'], { template: 'c_knows_u' }),
    row('story_opening', '剧情停点', '档案', '记忆 · 正文', ['dm', ...MEET]),
    row('mega_summary', '更早的剧情（大总结）', '档案', '记忆 · 正文', ['dm', 'group', 'heart']),
    row('story_recent', '没总结进去的正文摘要', '档案', '记忆 · 正文', ['dm', 'group', 'heart']),
    row('story_history', '最近一楼正文', '档案', '记忆 · 正文', ['dm', 'group']),
    row('chronicles', '手机纪事', '档案', '记忆 · 手机', CAST),
    row('soft_summaries', '聊天小结', '档案', '记忆 · 手机', ['dm', 'group', 'brain', ...PAIR]),
    row('member_private', '群成员和我的私聊', '档案', '记忆 · 手机', ['group'], { template: 'member_private' }),
    row('group_recent', '群里最近聊的', '档案', '记忆 · 手机', ['dm', ...PAIR]),
    row('agreements', '有效约定', '档案', '记忆 · 手机', CAST),
    row('notebook_recall', '小本本', '档案', '记忆 · 手机', [...NEAR, 'daily'], { template: 'notebook_recall' }),
    row('feed_context', '最近动态', '档案', '记忆 · 手机', ['dm', 'group']),
    row('peek_notice', '翻过 TA 手机之后', '档案', '记忆 · 手机', ['dm', 'brain', 'group'], { template: 'peek_notice' }),
    row('brain_archives', '各段人生的近况', '档案', '记忆 · 手机', ['brain', 'daily'], { template: 'brain_archives' }),
    row('brain_knowledge', '翻资料（知识库）', '档案', '记忆 · 手机', ['brain'], { template: 'brain_knowledge' }),
    row('brain_story', '正在玩的故事（破墙）', '档案', '记忆 · 正文', ['brain'], { template: 'brain_story' }),
    row('brain_feats', '刚拿到的成就', '档案', '记忆 · 手机', ['brain'], { template: 'brain_feats' }),
    row('morning_told', '今天那页写过什么', '档案', '记忆 · 手机', ['brain'], { template: 'morning_told' }),
    row('daily_told', '今天放在主屏上的', '档案', '记忆 · 手机', ['brain'], { template: 'daily_told' }),
    row('past', '以前写过的（信 / 去处 / 日记 / 早晨页 / 卡片）', '档案', '记忆 · 手机', ['letter', 'trip', 'diary', 'morning', 'daily'], { template: { morning: 'morning_past', daily: 'daily_past' } }),
    row('recent_phone', '在这之前的手机聊天', '档案', '记忆 · 手机', PAIR),
    row('source', '本次资料', '档案', '档案', TASKS, { template: { plaza: 'plaza_source' } }),
    row('now', '此刻（时间 / 天气 / 状态）', '档案', '档案', ['dm', 'group', 'brain', ...PAIR], { template: { dm: 'chat_poke_hint', brain: 'brain_now' } }),
    row('transcript', '聊天记录 / 到现在的经过', '档案', '聊天记录', ['dm', 'group', ...BRAIN, ...MEET, ...LINE]),
    row('known_scope', '各人知道什么', '档案', '档案', ['dm', 'group'], { template: 'known_scope' }),
    row('if_setting', 'IF 设定', '档案', '记忆 · 设定卡', CAST, { template: 'if_setting' }),
    row('archive_close', '档案结束', '档案', '档案', ALL, { template: 'archive_close', always: true, pin: 1 }),

    row('core_output', '核心输出要求', '任务', '任务', ALL, { template: 'core_output', split: true, always: true, pin: -1 }),
    row('bilingual', '双语增强', '任务', '任务', ALL, { template: 'bilingual', off: true }),
    row('task', '本场任务', '任务', '任务', ALL, { template: {
        dm: 'chat_reply_rules', group: 'group_task', brain: 'brain_task', morning: 'morning_task', daily: 'daily_task', heart: 'heart_task', stage: 'life_stage_task', novel: 'life_novel_task',
        call: 'life_call_task', stay: 'life_stay_task', letter: 'mail_letter_task', trip: 'mail_trip_task', diary: 'diary_task',
        feed: 'feed_refresh_task', peek: 'peek_phone', schedule: 'schedule_batch', summary: 'soft_summary', clean: 'card_clean',
        weather: 'story_weather', draw: 'draw_task', plaza: 'plaza_task' }, always: true }),
    row('brain_wall', '破墙聊剧情', '任务', '任务', ['brain'], { template: 'brain_wall' }),
    row('group_actions', '群里的表情与动作', '任务', '任务', ['group'], { template: 'floor_group_rich' }),
    row('rich_rules', '能发的东西', '任务', '任务', ['dm', 'group', 'brain'], { template: 'chat_rich_rules' }),
    row('avatar_rules', '换头像', '任务', '任务', ['dm', 'group', 'brain', 'schedule'], { template: 'avatar_rules' }),
    row('photo_rules', '主动分享图片', '任务', '任务', ['dm', 'group', 'brain'], { template: 'chat_photo_rules' }),
    row('photo_draw', '分享图片时写好画面（生图）', '任务', '任务', ['dm', 'group', 'brain'], { template: 'chat_photo_draw' }),
    row('retract_rules', '撤回与引用', '任务', '任务', ['dm', 'group', 'brain'], { template: 'chat_retract_rules' }),
    row('share_rules', '随手分享', '任务', '任务', ['dm', 'group', 'brain'], { template: 'chat_share_rules' }),
    row('inner_voice_rules', '透视', '任务', '任务', ['dm', 'brain'], { template: 'chat_inner_voice_rules' }),
    row('relation_rules', '核对关系', '任务', '任务', ['summary'], { template: 'summary_relation' }),
    row('notebook_rules', '小本本 · 怎么记', '任务', '任务', ['dm', 'brain', 'summary'], { template: 'notebook_rules' }),
    row('brain_later', '晚点想起', '任务', '任务', ['brain'], { template: 'brain_later' }),
    row('feed_rules', '朋友圈与微博', '任务', '任务', ['dm', 'group'], { template: 'chat_feed_rules' }),
    row('mail_rules', '主动寄信', '任务', '任务', ['dm'], { template: 'mail_chat_rules' }),

    row('voice', '口吻与风格总则', '风格', '风格', CAST, { template: {
        stage: 'life_stage_voice', novel: 'life_stage_voice', call: 'life_call_voice', stay: 'life_stay_voice', letter: 'mail_voice', trip: 'mail_voice', diary: 'mail_voice', heart: 'heart_voice' } }),

    row('input', '最新输入', '尾部', '最新输入', ALL, { role: 'user', always: true, pin: -1, template: { group: 'group_watch', brain: 'brain_opener', morning: 'morning_page', daily: 'daily_page', plaza: 'plaza_input' } }),
    row('confirm', '确认任务', '尾部', '头尾', ALL, { template: 'confirm', role: 'assistant' }),
    row('brain_persona', '主脑人格', '尾部', '风格', BRAIN, { template: 'brain_persona_yuansheng', always: true }),
    row('brain_custom', '你给主脑定的样子', '尾部', '风格', BRAIN, { template: 'brain_custom' }),
    row('format', '格式强调', '尾部', '头尾', ALL, { template: 'format', always: true, pin: 1 }),
    row('tail', '系统尾', '尾部', '头尾', ALL, { template: 'tail', locked: true }),
];
const builtins = new Map(catalog.map(entry => [entry.id, entry]));
const inScene = scene => {
    if (!Object.hasOwn(SCENES, scene)) throw new Error('未知场景：' + scene);
    return catalog.filter(entry => entry.scenes.includes(scene));
};
const fresh = entry => ({ id: entry.id, kind: 'builtin', enabled: !entry.off });

export const scenesOf = id => builtins.get(id)?.scenes ?? [];
export const defaultLayout = (scene = 'dm') => inScene(scene).map(fresh);

export function describeBlock(block, scene = 'dm') {
    if (block.kind === 'custom') return { title: block.title, section: '', group: '自定义', role: block.role, template: '' };
    const { title, section, group, role, template, locked, pin, split, always } = builtins.get(block.id);
    return { title: block.id === 'task' ? SCENES[scene] : title, section, group, role, locked: !!(locked || pin), always: !!always, split: !!split,
        template: typeof template === 'string' ? template : template[scene] ?? '' };
}

// 词条只在自己那一段里挪：资料不出档案，任务不跑到最新输入后面，格式永远在最末。自定义词条跟着前一条走。
const SECTIONS = ['头部', '档案', '任务', '风格', '尾部'];
function bySection(blocks) {
    let at = 0;
    return blocks.map(block => {
        const entry = builtins.get(block.id);
        if (entry) at = SECTIONS.indexOf(entry.section) + (block.id === 'archive_close' ? 1 : 0);
        return { block, key: entry ? SECTIONS.indexOf(entry.section) * 3 + (entry.pin ?? 0) : at * 3 };
    }).sort((a, b) => a.key - b.key).map(item => item.block);
}

export function normalizeLayout(raw, scene = 'dm') {
    const rows = inScene(scene);
    if (!Array.isArray(raw)) return rows.map(fresh);
    const allowed = new Set(rows.map(entry => entry.id));
    const seen = new Set();
    const result = [];
    for (const item of raw) {
        const id = item?.id;
        if (typeof id !== 'string' || !id.trim() || seen.has(id)) continue;
        const enabled = item.enabled !== false;
        if (item.kind === 'builtin' && allowed.has(id)) {
            result.push({ id, kind: 'builtin', enabled: enabled || !!builtins.get(id).always });
        } else if (item.kind === 'custom' && !builtins.has(id)) {
            result.push({
                id, kind: 'custom', enabled,
                title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '自定义词条',
                role: ['user', 'assistant'].includes(item.role) ? item.role : 'system',
                text: typeof item.text === 'string' ? item.text : '',
            });
        } else continue;
        seen.add(id);
    }
    // 首尾固定。缺的词条按默认顺序，补在它前一条的后面。
    const edge = entry => result.find(b => b.id === entry.id) ?? fresh(entry);
    const middle = result.filter(b => !builtins.get(b.id)?.locked);
    rows.slice(1, -1).forEach((entry, i) => {
        if (!seen.has(entry.id)) middle.splice(middle.findIndex(b => b.id === rows[i].id) + 1, 0, fresh(entry));
    });
    return [edge(rows[0]), ...bySection(middle), edge(rows.at(-1))];
}

/** 每个场景一份完整的顺序与开关。没有「墓碑工程」这一条的是旧骨架，整份换成默认。 */
export function normalizeLayouts(raw) {
    const usable = scene => Array.isArray(raw?.[scene]) && raw[scene].some(b => b?.id === 'head_core');
    return Object.fromEntries(ALL.map(scene => [scene, normalizeLayout(usable(scene) ? raw[scene] : null, scene)]));
}

// 读档、导入宽容修复，主动编辑则明确拒绝越界和删除内置项。
export function validateLayout(layout, scene = 'dm') {
    const rows = inScene(scene);
    if (!Array.isArray(layout) || layout[0]?.id !== rows[0].id || layout.at(-1)?.id !== rows.at(-1).id) throw new Error('第一条和最后一条的位置已锁定');
    const clean = normalizeLayout(layout, scene);
    const kinds = new Map(layout.map(b => [b?.id, b?.kind]));
    if (layout.length !== clean.length || kinds.size !== clean.length || clean.some(b => kinds.get(b.id) !== b.kind)) {
        throw new Error('内置词条不可删除，词条编号必须有效且唯一');
    }
    return clean;
}
