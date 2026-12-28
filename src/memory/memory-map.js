// 记忆总表：每一种记忆从哪来、在哪些场景带出、带多少。手机里的「记忆」页和 方案/记忆总览.md 都读这一份。
// 改了带出的条数或条件，要同时改这里；测试会核对聊天类场景和词条表是否对得上。
import { SCENES } from './prompt-layout.js';

// 和一位联系人的专门场景：对戏、长文、打电话、一起待着、回信、出门、交换日记、心声卡片，共用一套资料。
const PAIR = ['stage', 'novel', 'call', 'stay', 'letter', 'trip', 'diary', 'heart'];
const pair = (rule, scenes = PAIR) => Object.fromEntries(scenes.map(id => [id, rule]));
const card = { dm: '打开的卡片全带', group: '全体成员的都带', ...pair('打开的卡片全带'), feed: '打开的卡片全带', peek: '打开的卡片全带' };
const talk = { dm: '全带', group: '全带，一张关系网只写一遍', ...pair('全带') };
const file = { ...talk, feed: '每张关系网各带一份', peek: '全带' };
export const MEMORY_MAP = Object.freeze([
    { id: 'source', group: '设定卡', title: '广场发言身份', from: '选中的联系人', scenes: { plaza: '只带本名、人设和口吻前 1800 字' } },
    { id: 'input', group: '手机', title: '广场帖子', from: '本次打开的帖子与回复', scenes: { plaza: '脱敏摘录、最多 6 条评论和回复对象，不写回记忆' } },
    { id: 'persona', group: '设定卡', title: '人设', from: '联系人 → 设定卡组', scenes: { ...card, schedule: '打开的卡片全带', draw: '还没写长相时，带前 3000 字' } },
    { id: 'world', group: '设定卡', title: '世界观', from: '资料：卡的世界观加本开局增补', scenes: { ...file, schedule: '只带前 200 字' } },
    { id: 'history', group: '设定卡', title: '前情', from: '资料，只有「从已有剧情开始」的人生有', scenes: file },
    { id: 'relations', group: '设定卡', title: '关系图', from: '资料，TA 所在的那张关系网', scenes: file },
    { id: 'cast', group: '设定卡', title: '人物总览', from: '资料，TA 所在的那张关系网', scenes: { ...talk, feed: '每张关系网各带一份' } },
    { id: 'with_user', group: '设定卡', title: '对我的关系与经历', from: '资料，按开局分开', scenes: { dm: '全带', ...pair('全带'), group: '', peek: '全带' } },
    { id: 'if_setting', group: '设定卡', title: 'IF 设定', from: '资料，这个开局和原设定不同的地方', scenes: { ...file, schedule: '全带' } },
    { id: 'extras', group: '设定卡', title: '补充设定 / 世界书', from: '补充卡，加角色卡世界书里被提到的条目', scenes: {
        dm: '补充卡全带；世界书看最近 12 条里有没有关键词', group: '补充卡全带；世界书看最近 12 条里有没有关键词',
        ...pair('补充卡全带；世界书看眼前这几段里有没有关键词') } },

    { id: 'user_persona', group: '我和 TA', title: '我的人设', from: '联系人里单独写的 → 我的身份 → 酒馆人设，取第一个有的', scenes: {
        dm: '没关就带', group: '没关就带，不带单独写给某人的', ...pair('没关就带'), clean: '没关就带' } },
    { id: 'relation_now', group: '我和 TA', title: '目前的关系', from: '联系人 → 目前关系；小结时会核对', scenes: {
        dm: '写了就带', brain: '写了就带', morning: '写了就带', daily: '写了就带', ...pair('写了就带'), summary: '拿来核对变没变' } },
    { id: 'c_knows_u', group: '我和 TA', title: 'TA 知道的我', from: '联系人 → TA 知道的我', scenes: {
        dm: '写了就带', brain: '写了就带', morning: '写了就带', daily: '写了就带', ...pair('写了就带') } },

    { id: 'story_opening', group: '正文', title: '剧情停点', from: '从剧情开局的人生', scenes: { dm: '只在第一次聊天前带', stage: '有就带', novel: '有就带' } },
    { id: 'mega_summary', group: '正文', title: '更早的剧情（大总结）', from: '酒馆正文的大总结', scenes: {
        dm: '有就带，去掉里面的手机格式行', group: '同私聊', feed: '在主场聊天里带；正文里的手机不带', peek: '在主场聊天里带', heart: '只在正文里的手机带' } },
    { id: 'story_recent', group: '正文', title: '没总结进去的正文摘要', from: '酒馆正文每层的摘要', scenes: {
        dm: '大总结之后的全带，没有大总结就全部；超过字数上限丢最旧的', group: '同私聊', heart: '最近 6 条，只在正文里的手机带', feed: '最近 1 条', peek: '最近 1 条', schedule: '最近 1 条', weather: '最近 1 条' } },
    { id: 'story_history', group: '正文', title: '最近一楼正文', from: '酒馆正文原文', scenes: {
        dm: '按设置里的楼层数和字数', group: '按设置里的楼层数和字数', feed: '按设置里的楼层数和字数', peek: '按设置里的楼层数和字数',
        clean: '勾选了才带', weather: '最近 4 段' } },

    { id: 'chronicles', group: '手机', title: '手机纪事', from: '小结、散场时写下的事实', scenes: {
        dm: '最近 5 条', group: '最近 5 条，公开的和本群的', ...pair('最近 3 条'), schedule: '最近 4 条' } },
    { id: 'soft_summaries', group: '手机', title: '聊天小结', from: '每满约 40 条或跨天，TA 写一则日记', scenes: {
        dm: '最近 2 则', group: '最近 2 则', brain: '最近 5 则', ...pair('上一段剧情之后的，最多 3 则') } },
    { id: 'member_private', group: '手机', title: '群成员和我的私聊', from: '每位成员最近一则聊天小结，没有就取最近几句', scenes: { group: '每人不超过 80 字，没聊过的不写' } },
    { id: 'agreements', group: '手机', title: '有效约定', from: '双方确认过、还没过去的约定', scenes: {
        dm: '全带', group: '全带，公开的和本群的', ...pair('最近 6 条'), peek: '全带', schedule: '全带' } },
    { id: 'notebook_recall', group: '手机', title: '小本本', from: 'TA 替你记着的事。默认整本都带，也可以改成只挑和话题沾边的', scenes: {
        dm: '整本', brain: '整本', daily: '整本', ...pair('按设置带整本，或按当前话题挑选') } },
    { id: 'feed_context', group: '手机', title: '最近动态', from: '朋友圈与微博', scenes: {
        dm: '轮到顺便刷动态的那一轮才带，最近 8 帖', group: '只有正文里的群会带，轮到顺便刷动态的那一轮，最近 8 帖', feed: '最近 8 帖', peek: 'TA 最近 12 帖', summary: 'TA 参与过的' } },
    { id: 'avatar_rules', group: '手机', title: '头像盒', from: '备注和资料', scenes: { dm: '可见的头像名和最近发的图', group: '按成员列出可选头像', brain: '主脑自己的头像盒', schedule: '到点复核可见性' } },
    { id: 'peek_notice', group: '手机', title: '翻过 TA 手机之后', from: '查手机', scenes: { dm: '动过手的痕迹只带一次；TA 惦记的事和你翻开过的内容带三天', brain: '只带主脑自己的查手机记录，察觉后标为已说过', group:'仅无用户群里已有的未读异常；没有则空' } },
    { id: 'recent_phone', group: '手机', title: '在这之前的手机聊天', from: '手机聊天原文', scenes: { stage: '最近 8 条', novel: '最近 8 条，酒馆长文只带本次小结之后的聊天', call: '最近 16 条', stay: '最近 16 条', letter: '最近 24 条，加最近 3 段剧情的摘要', trip: '最近 24 条，加最近 3 段剧情的摘要', diary: '最近 24 条，加最近 3 段剧情的摘要', heart: '最近 24 条，加最近 3 段剧情的摘要' } },
    { id: 'group_recent', group: '手机', title: '群里最近聊的', from: 'TA 也在的群，包括你不在的', scenes: { dm: '三天内，最多 2 个群各 12 条；正文里的手机不限天数', ...pair('三天内，最多 2 个群各 12 条') } },
    { id: 'past', group: '手机', title: '以前写过的', from: '信箱、去过的地方、日记本、早晨页、主屏卡片', scenes: { letter: '两人最近往来的信', trip: '去过的地方，最近 8 处', diary: '本子前 3 页', morning: '前 3 天写的', daily: '最近 7 天的标题' } },
    { id: 'brain_archives', group: '手机', title: '各段人生的近况', from: '主脑资料页打开后，各段人生的最新小结', scenes: { brain: '最多 6 段', daily: '最多 6 段' } },
    { id: 'brain_story', group: '正文', title: '正在玩的故事', from: '酒馆里开着的聊天，开了破墙模式才读', scenes: { brain: '角色卡、人设、前情和全部正文' } },
    { id: 'brain_names', group: '我和 TA', title: '认人', from: '主脑资料里的本名、故事里的角色名、编号', scenes: { brain: '每次都带', morning: '每次都带', daily: '每次都带' } },
    { id: 'brain_feats', group: '手机', title: '刚拿到的成就', from: '手机成就', scenes: { brain: '新拿到的，说过就不再带' } },
    { id: 'morning_told', group: '手机', title: '今天那页写过什么', from: '早晨一页', scenes: { brain: '当天写过才带' } },
    { id: 'daily_told', group: '手机', title: '今天放在主屏上的', from: '主屏卡片「每日一读」', scenes: { brain: '当天写过才带' } },
    { id: 'brain_knowledge', group: '手机', title: '翻资料（知识库）', from: '蓝图使用手册', scenes: { brain: '问到用法才带，最多 3 条' } },
    { id: 'transcript', group: '手机', title: '聊天记录', from: '手机聊天原文；线下模式中是这一段剧情的经过', scenes: {
        dm: '最近 50 条（设置可到 300）', group: '最近 50 条（设置可到 300）', brain: '最近 50 条（设置可到 300）', morning: '最近 12 条', daily: '最近 12 条',
        call: '这通电话最近 120 句', stay: '只带此前剧情的一句摘要', stage: '这一段剧情的原文，攒长了把前面的压成一则总结；长文只有紧挨着的一段给全文', novel: '这一段剧情的原文，攒长了把前面的压成一则总结', feed: '最近 8 条；正文里的手机不带', peek: '最近 20 条',
        schedule: '最近 6 条', summary: '上次小结之后的全部' } },
]);

/** 一个场景的记忆清单。blocks = 这一轮试拼的词条，用来标出实际用量。 */
export function memoryFor(scene, blocks = []) {
    const live = new Map(blocks.map(block => [block.id, block]));
    return MEMORY_MAP.map(({ id, group, title, from, scenes }) => {
        const rule = scenes[scene] ?? '', block = live.get(id);
        const state = !rule ? 'never' : !block ? 'packed' : block.empty ? 'empty' : 'on';
        return { id, group, title, from, rule, state, tokens: block?.tokens ?? 0, count: block?.count };
    });
}

export function memoryMarkdown() {
    const scenes = Object.entries(SCENES);
    const lines = ['# 蓝图 Live 记忆总览', '', '由 `扩展/scripts/prompt-book.mjs` 从 `src/memory/memory-map.js` 生成，别手改。手机里看：设置 → 提示词 → 记忆。', '',
        '## 一眼看全', '', '● 带　空白 不带', '', `| 记忆 | ${scenes.map(([, name]) => name).join(' | ')} |`, `| --- | ${scenes.map(() => ':-:').join(' | ')} |`];
    for (const row of MEMORY_MAP) lines.push(`| ${row.title} | ${scenes.map(([id]) => row.scenes[id] ? '●' : '').join(' | ')} |`);
    lines.push('', '## 每个场景带多少');
    for (const [scene, name] of scenes) {
        lines.push('', `### ${name}`, '');
        let group = '';
        for (const row of memoryFor(scene).filter(item => item.rule)) {
            if (row.group !== group) lines.push(`- **${group = row.group}**`);
            lines.push(`  - ${row.title}：${row.rule}（${row.from}）`);
        }
    }
    return lines.join('\n') + '\n';
}
