// 提示词工坊的内核：列出词条、检查改动、拿示例资料试拼任意一个场景。只读，不发请求。
import { commentRequest } from '../plaza/comment-prompt.js';
import { searchAllowed } from '../media/search.js';
import { SCENES, normalizeLayouts, scenesOf } from './prompt-layout.js';
import { buildRewriteRequest } from '../realtime/schedule-reveal.js';
import { buildWeatherRequest } from '../realtime/story-weather.js';
import { buildVisionMessages } from '../core/vision-caption.js';
import { PROMPT_MODULES, PROMPT_TEMPLATES } from '../../prompts/templates.js';
import { createDefaultSettings, createContact, createThread } from '../storage/schema.js';
import { buildChatMessages } from './prompt-builder.js';
import { buildStageMessages } from './stage-prompt.js';
import { letterSignal, tripSignal } from './mail-format.js';
import { diarySignal } from './diary-format.js';
import { buildDrawRequest } from './draw-prompt.js';
import { buildCleanRequest, STORY_SECTIONS } from './clean/prompt.js';
import { buildSummaryRequest } from './soft-summary.js';
import { buildBatchRequest } from '../realtime/schedule-plan.js';
import { buildFeedRequest } from '../social/feed-service.js';
import { AFTER_IDS, previewAfter, previewPeek } from '../peek/peek-preview.js';
import { groupRoster } from '../core/floor-groups.js';
import { resolvePhoneClock } from '../realtime/clocks.js';
import { dossierFor } from './dossier-source.js';
import { fillNames } from './macros.js';
import { personLevel } from './person-level.js';
import { promptAmount, renderTemplate, resolvePrompt, listPromptTemplates } from './prompts.js';
import { assembleRequest, buildTask, messageTokens } from './request.js';
import { CHAT_KEYWORDS, TASK_KEYWORDS } from './output-protocol.js';

const variableLabels = {
    charName: '当前角色的名字',
    groupName: '当前群聊的名称', roster: '本轮可发言的群成员名单', amount: '当前回信条数偏好',
    altOwner: '这次可以写谁的小号', knownStickers: '此轮可使用的表情列表', stickers: '群聊可用的表情名称',
    presenceText: '角色当前是忙线还是睡着', doing: '角色正在做的事', searchLine: '本轮真实动态的候选内容',
    items: '本轮提供的条目明细', maxPosts: '一轮最多新增的帖子数', maxComments: '一轮评论与回复的合计上限',
    posters: '单独设过的人和各自发得多不多', npcShare: '非联系人作者所占的比例', length: '希望生成的正文长度', content: '这一条的资料正文',
    categories: '小本本用来归档的分类', extractBlock: '选好的素材，每段前面带编号', currentBlock: '这个开局现有的资料',
    sections: '本次选中的分区或被翻看的分区名称',
    dateText: '本轮任务使用的日期', messagesText: '上次小结以来的聊天与动态', current: '存档里已有的关系',
    personaCard: '当前角色的人设与世界观', worldLabel: '联系人采用的世界时间模式', weekday: '当前星期几',
    festivalLine: '当地正在过的节日', weatherLine: '任务所需的当前天气', userStatusLine: '用户设定的当前状态', relationNow: '两人目前的关系',
    intent: '这段剧情想写什么',
    storyRecent: '正文或此前的剧情进展', agreements: '双方当前仍有效的约定', chronicles: '过去写入的手机纪事',
    lastChatLines: '最近几条手机消息', offlineHours: '离线上次到现在的小时数', nowText: '当前日期和钟点',
    recentChat: '用来核对预写的近期消息', pendingList: '用短编号罗列的待发消息', lives: '用户允许主脑了解的人生近况',
    date: '今天的日期', period: '当前是早晨、白天还是夜间', clock: '当前钟点', festival: '今天的节日',
    gap: '距离上次对话的时间', weather: '当前的天气信息', personality: '用户为主脑自定的性格',
    farmerName: '果农的名字', brainName: '主脑的名字',
    realName: '用户本人的名字，在主脑资料里填', storyUser: '用户在酒馆故事里扮演的角色名', userId: '用户的蓝图编号',
    storyName: '酒馆里开着的故事', floors: '这段故事的楼数', storyPersona: '用户在故事里的人设', storyCard: '故事的角色卡设定', storyText: '前情总结与全部正文',
    what: '用户这段时间要做的事', minutes: '一起待多少分钟', mood: '这段时间的气氛（平常或睡前）',
    cards: '这一趟要写几张明信片', hours: '这一趟总共多少小时', userName: '用户在正文里的名字', known: '已经登记过的手机名片', bilingualNames: '开了双语气泡的人',
    app: '应用原来的名字', appName: '应用现在的名字', crowd: '用户写的「这里都是什么人」',
    name: '说的是哪一位', handle: '小号的网名', real: '小号正主的名字',
    voice: '用户为主脑自定的口吻', version: '本轮参考的知识库版本',
};

export function describePromptModules(settings) {
    const entries = Object.fromEntries(listPromptTemplates(settings).map(entry => [entry.id, entry]));
    return PROMPT_MODULES.map(({ id, title, templates }) => ({ id, title, templates: templates.map(key => {
        const { name, stage, purpose, overridden, stale, defaults, current, variables } = entries[key];
        const { tips, persona, credit, locked } = PROMPT_TEMPLATES[key];
        return { id: key, name, stage, purpose, tips: tips ?? '', persona: persona ?? null, credit: credit ?? null, locked: !!locked, overridden, stale,
            variables: variables.map(name => ({ name, label: variableLabels[name] ?? '发送请求时填入的资料' })),
            fields: Object.fromEntries(Object.keys(defaults).map(field => [field, { default: defaults[field], current: current[field] }])) };
    }) }));
}

const references = text => [...String(text ?? '').matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(m => m[1]);
export function lintPrompt(id, fields = {}) {
    const def = resolvePrompt(id);
    const results = [];
    const report = (level, message) => results.push({ level, message });
    for (const [field, text] of Object.entries(fields)) {
        const original = def[field];
        if (typeof original !== 'string' || typeof text !== 'string') continue;
        const actual = references(text);
        // 跟着开关走的行可以整行删掉，里面的变量不算必填
        for (const key of new Set(references(original.replace(/^\{\{\/\/\w+\}\}.*$/gm, '')))) if (!actual.includes(key)) report('error', `${field} 缺少 {{${key}}}`);
        for (const key of new Set(actual)) if (!def.variables.includes(key) && !references(original).includes(key)) report('error', `${field} 不能使用 {{${key}}}`);
        for (const token of ['[LOAD:]', '<live>', '</live>', '<blueprint_archive>', '</blueprint_archive>']) {
            if (original.includes(token) && !text.includes(token)) report('warn', `${field} 缺少 ${token}`);
        }
        for (const [slot] of original.matchAll(/\{\{(?:set|get)var::[^:{}]+(?:::|\}\})/g)) {
            if (!text.includes(slot)) report('warn', slot.startsWith('{{get') ? `少了 ${slot}，尾部不再列出这一项` : `少了 ${slot}…}}，尾部格式会用默认的那一句`);
        }
        const keys = new Set([...CHAT_KEYWORDS, ...Object.values(TASK_KEYWORDS).flat()]);
        for (const key of keys) {
            const pattern = new RegExp(`(?:^|[\\n「> ])(?:##\\s+)?${key}(?=\\s|[:：]|$)`, 'm');
            if (pattern.test(original) && !pattern.test(text)) report('warn', `${field} 缺少格式关键词「${key}」`);
        }
        const cap = '新帖最多 {{maxPosts}} 条，评论和回复合计最多 {{maxComments}} 条。';
        if (original.includes(cap) && !text.includes(cap)) report('warn', '动态上限句发生变化，选择不限时可能无法省略上限');
        // 任务自己的大标题随便改；查手机、清洗分区里的「## 标题」手机要认。
        const own = /^(?:peek_form|clean_|card_clean_places)/.test(id) ? '' : original.split('\n')[0];
        for (const heading of (original.match(/^## .+$/gm) ?? []).filter(line => line !== own)) {
            if (!text.split('\n').includes(heading)) report('error', `缺少分区标题「${heading}」`);
        }
    }
    return results;
}

const now = Date.UTC(2026, 11, 23, 11);
const DOSSIER_IDS = ['cast', 'with_user', 'known_scope', 'if_setting'];
const sampleDossier = { world: '临江：南方的河港小城，雨多，老街铺面多半传了几代。', relations: 'graph LR\n  A[沈既白] -->|熟客| B[用户]\n  A -->|邻居| C[林屿]',
    cast: '沈既白：旧书店老板。\n林屿：隔壁花店的老板。', toUser: '记得用户爱找旧地图。', past: '上个月两人一起修好了书架。', ifSetting: '书店去年冬天已经搬到车站旁。', prior: '', ready: true };
function fixture(view, contactId, focus) {
    const contact = view?.contacts?.[contactId] ?? createContact({
        id: 'preview', name: '沈既白', personaCard: '经营旧书店，习惯把银杏叶夹在书里。',
    });
    const id = contact.id;
    const userLabel = view?.user?.displayName || '小满';
    const input = '雨停了。今晚还在车站见吗？';
    const thread = structuredClone(view?.threads?.[id] ?? createThread(id));
    thread.hotMessages.push({ id: 'prompt-preview-input', from: 'me', kind: 'text', text: input, createdAt: now, deliveryState: 'sent' });
    thread.knowsUser ??= { text: '喜欢收集旧地图。' };
    thread.relationNow ??= { text: '两人是熟识的朋友。' };
    thread.notebook ||= [];
    const state = {
        ...view, worldMode: view?.worldMode ?? 'co_world', user: { displayName: userLabel, persona: '爱找旧地图。', ...view?.user },
        contacts: { ...view?.contacts, [id]: { ...contact, ...(view && !DOSSIER_IDS.includes(focus) || dossierFor(view, contact).ready ? {} : { dossier: sampleDossier }), perspective: true, presence: 'busy', doing: '给旧书包封面' } },
        threads: { ...view?.threads, [id]: thread }, agreements: view?.agreements ?? [], chronicles: view?.chronicles ?? [],
    };
    return { contact, id, userLabel, input, state, sample: !view?.contacts?.[contactId] };
}

/** 这条词条在哪个场景里能看到。 */
function sceneOf(id) {
    if (id === 'member_private' || ['peek_group_alarm','group_quiet_task','group_quiet_input'].includes(id)) return 'group';
    if (id === 'peek_group_ask') return 'dm';
    if (id.startsWith('brain_')) return 'brain';
    if (id.startsWith('plaza_')) return 'plaza';
    if (id.startsWith('morning_')) return id === 'morning_told' ? 'brain' : 'morning';
    if (id.startsWith('daily_')) return id === 'daily_told' ? 'brain' : 'daily';
    if (id.startsWith('heart_')) return 'heart';
    if (id.startsWith('life_call_')) return 'call';
    if (id.startsWith('life_stay_')) return 'stay';
    if (id.startsWith('mail_trip_')) return 'trip';
    if (id.startsWith('mail_letter_') || id === 'mail_voice') return 'letter';
    if (id.startsWith('diary_')) return 'diary';
    if (id.startsWith('life_novel_')) return 'novel';
    if (id.startsWith('life_stage_')) return 'stage';
    if (id.startsWith('peek_') && !AFTER_IDS.includes(id)) return 'peek';
    if (id.startsWith('card_clean') || id.startsWith('clean_')) return 'clean';
    if (['soft_summary', 'soft_summary_group', 'meet_digest', 'summary_relation', 'notebook_rules'].includes(id)) return 'summary';
    if (id.startsWith('schedule_')) return 'schedule';
    if (id.startsWith('feed_')) return 'feed';
    if (id.startsWith('draw_')) return 'draw';
    if (id === 'story_weather') return 'weather';
    return PROMPT_TEMPLATES[id]?.module === 'group' ? 'group' : 'dm';
}

/** 试看时把默认关着的词条也打开，否则改了看不见。 */
function switchOn(settings, scene, id) {
    const block = { chat_inner_voice_rules: 'inner_voice_rules', chat_rich_rules: 'rich_rules', chat_photo_rules: 'photo_rules', chat_photo_draw: 'photo_draw', chat_retract_rules: 'retract_rules',
        chat_share_rules: 'share_rules', chat_feed_rules: 'feed_rules', summary_relation: 'relation_rules', floor_group_rich: 'group_actions', mail_chat_rules: 'mail_rules' }[id] ?? id;
    if (!scenesOf(block).includes(scene)) return settings;
    const layouts = normalizeLayouts(settings.prompts?.layouts);
    layouts[scene] = layouts[scene].map(b => b.id === block ? { ...b, enabled: true } : b);
    return { ...settings, prompts: { ...settings.prompts, layouts }, ...(block === 'photo_draw' && { draw: { ...settings.draw, enabled: true } }) };
}

export function previewPrompt(id, { settings = createDefaultSettings(), view, contactId, draft } = {}) {
    const def = resolvePrompt(id, settings);
    const open = '\uE100', close = '\uE101';
    const fields = Object.fromEntries(['text', 'system', 'user'].filter(key => typeof def[key] === 'string').map(key => {
        const value = typeof draft?.[key] === 'string' && draft[key].trim() ? draft[key].slice(0, 12_000) : def[key];
        return [key, open + value + close];
    }));
    settings = { ...settings, prompts: { ...settings.prompts, overrides: { ...settings.prompts?.overrides, [id]: fields } } };
    const { messages, sample } = previewScene(sceneOf(id), { settings, view, contactId, focus: id });
    const highlights = [];
    const cleaned = messages.map(({ role, content }, message) => {
        let start = 0, text = '';
        for (const part of content.split(/([\uE100\uE101])/)) {
            if (part === open) start = text.length;
            else if (part === close) highlights.push({ message, start, end: text.length });
            else text += part;
        }
        return { role, content: text };
    });
    return { messages: cleaned, highlights, tokens: messageTokens(cleaned), sample };
}

/** 用示例资料（或选中的联系人）试拼一个场景。focus = 正在看的词条，会补上让它出现的条件。 */
export function previewScene(scene, { settings = createDefaultSettings(), view, contactId, focus = '' } = {}) {
    if (!Object.hasOwn(SCENES, scene)) throw new Error('未知场景');
    const f = fixture(view, contactId, focus);
    if (focus) settings = switchOn(settings, scene, focus);
    const { messages, blocks } = sceneRequest(scene, f, settings, focus);
    return { messages, blocks: blocks ?? [], tokens: messageTokens(messages), sample: f.sample, contact: f.contact };
}

function sceneRequest(scene, f, settings, id) {
    const { state, contact, userLabel, input } = f;
    const thread = state.threads[f.id];
    const clockInfo = resolvePhoneClock({ worldMode: state.worldMode, now, offsetMinutes: 480 });
    const archive = [contact.name, contact.personaCard, userLabel + '：' + input].filter(Boolean).join('\n');
    const names = { charName: contact.name, userName: userLabel };
    if (id === 'brain_phone_life') return { messages: [{ role: 'system', content: resolvePrompt(id, settings).text }] };
    if (id.startsWith('farmer_')) { // 果农的几条夹在人设、关系和动态里，单独看
        const names = { farmerName: '果农', brainName: '主脑' };
        const text = renderTemplate(resolvePrompt(id, settings).text, { ...names, persona: renderTemplate(resolvePrompt('farmer_persona', settings).text, names) });
        return { messages: [{ role: 'system', content: fillNames(text, { charName: '果农', userName: userLabel }) }] };
    }
    if (id === 'vision_caption') return { messages: buildVisionMessages(settings, '').map(({ role, content }) => ({
        role, content: content.map(part => part.type === 'text' ? part.text : '［示例图片］').join('\n'),
    })) };
    // 交给酒馆正文的、夹在人设里的几段不单独占词条，单独看。
    const alone = { offline_open_intent: { intent: '只写沈既白整理旧地图' }, offline_open_continue: {}, life_meet_world_contact: { charName: contact.name }, life_meet_supplement: { content: '- 约好今晚在车站见。\n- 沈既白把银杏书签带在身上。' },
        bond_chat: {}, bond_relationship: { mine: 'deleted', theirs: 'ok' }, bond_plan_letter: {}, bond_plan_declined: {}, bond_plan: { relationship: userLabel + '删除了' + contact.name + '。', letterOption: resolvePrompt('bond_plan_letter', settings).text },
        bond_plan_required: {}, bond_plan_phone_only: {}, bond_plan_encounters_only: {}, bond_plan_encounters: { count: 2 },
        bond_encounter_open: { charName: contact.name, place: '旧书店收银台旁', intent: '选一本旧书' },
        bond_visit_open: { charName: contact.name, place: '旧书店收银台旁', intent: '把借走的书放在柜台上' },
        bond_context: { relationship: contact.name + '拉黑了<user>' }, bond_story: {}, bond_floor_disconnected: {}, bond_floor_visit_guide: {}, bond_story_request: {},
        story_name_card: { userName: userLabel, known: '<!--手机名片｜晚安勿扰｜沈既白｜小号｜不知道-->' },
        story_alt_known: { handle: '晚安勿扰', real: contact.name }, story_alt_hidden: { handle: '晚安勿扰', real: contact.name } }[id];
    if (['bond_answer', 'bond_plan', 'bond_floor_disconnected'].includes(id)) {
        return buildStageMessages({ settings, chatState: state, contactId: f.id, userLabel, now, clockInfo,
            input: id === 'bond_answer' ? '能听我说完吗？' : '', generatedInput: true, bondTask: { id, vars: alone } });
    }
    if (alone) return { messages: [{ role: id.startsWith('offline_open_') ? 'user' : 'system', content: fillNames(renderTemplate(resolvePrompt(id, settings).text, alone), names) }] };
    switch (scene) {
    case 'brain': case 'morning': case 'daily': {
        const sample = key => tpl => tpl(key, { ...Object.fromEntries(resolvePrompt(key).variables.map(name => [name, variableLabels[name]])),
            amount: promptAmount(settings, 'chat'), knownStickers: '已知表情：探出头', clock: clockInfo.clock, date: clockInfo.displayDate,
            weekday: clockInfo.weekday, period: clockInfo.period, festival: '', weather: '', gap: '距上次聊天约 40 分钟', categories: '喜好、忌讳、日程',
            realName: `「${userLabel}」`, storyUser: key === 'brain_names' ? '「阿满」' : '阿满', userId: '001024', storyName: '旧书店', floors: 32,
            version: '示例', items: key === 'brain_knowledge' ? '查看信件：打开信箱。' : '「夜猫子」：连着三天过了零点还在聊天' });
        const self = {
            brain_names: sample('brain_names'), brain_owner: tpl => id === 'brain_owner' && tpl('brain_owner'),
            relation_now: tpl => tpl('relation_now', { content: '聊得来的搭档。' }), c_knows_u: tpl => tpl('c_knows_u', { content: '喜欢收集旧地图。' }),
            brain_persona: sample(id.startsWith('brain_persona_') ? id : 'brain_persona_yuansheng'), brain_custom: sample('brain_custom'),
        };
        if (scene === 'morning') return assembleRequest(settings, scene, {
            ...self, identity: sample('morning_identity'), past: tpl => tpl('morning_past', { content: '- 昨天降温，围巾在柜子左边。' }),
            transcript: () => '【最近的聊天】\n主脑：今天归档到一本菜谱。',
            task: tpl => tpl('morning_task', { amount: promptAmount(settings, 'morning', undefined, 'normal') }),
            input: tpl => tpl('morning_page', { clock: '07:40', content: '日子：2026-12-23 周三，冬至第二天\n天气：临江，小雨，5° 到 9°\n今天：和沈既白说好：车站见，19:00' }),
        }, { charName: '主脑', userName: userLabel });
        if (scene === 'daily') return assembleRequest(settings, scene, {
            ...self, identity: sample('daily_identity'), notebook_recall: tpl => tpl('notebook_recall', { content: '- 爱找旧书店' }), brain_archives: sample('brain_archives'),
            past: tpl => tpl('daily_past', { content: '- 猫为什么踩奶' }), transcript: () => '【最近的聊天】\n主脑：今天归档到一本菜谱。', task: tpl => tpl('daily_task'),
            input: tpl => tpl('daily_page', { date: '2026-12-23 周三', content: 'F1｜城南日报｜车站旁的旧书集市开了｜每周六上午，摊主多是退休教师。' }),
        }, { charName: '主脑', userName: userLabel });
        const share = searchAllowed({ settings, contact });
        return assembleRequest(settings, scene, {
            ...self, brain_story: sample('brain_story'), brain_feats: sample('brain_feats'), brain_wall: sample('brain_wall'),
            morning_told: tpl => tpl('morning_told', { content: '今天降温，围巾在柜子左边。' }),
            daily_told: tpl => tpl('daily_told', { content: '猫为什么踩奶\n小时候吃奶留下的动作。' }),
            identity: sample('brain_identity'), now: sample('brain_now'), task: sample('brain_task'),
            brain_archives: sample('brain_archives'), brain_knowledge: sample('brain_knowledge'),
            transcript: () => '【最近的聊天】\n主脑：今天归档到一本菜谱。', inner_voice_rules: sample('chat_inner_voice_rules'),
            rich_rules: tpl => tpl('chat_rich_rules', { share, can: { mood: true, pat: true } }), share_rules: tpl => share && tpl('chat_share_rules', { searchLine: '' }),
            notebook_rules: sample('notebook_rules'), brain_later: sample('brain_later'),
            input: tpl => id === 'brain_opener' ? tpl('brain_opener') : `<最新信号>\n${userLabel}：${input}\n</最新信号>`,
        }, { charName: '主脑', userName: userLabel });
    }
    case 'stage': case 'novel': case 'call': case 'stay': case 'letter': case 'trip': case 'diary': case 'heart':
        if (id.endsWith('_voice')) state.contacts[f.id].chatVoice ||= '句子短，熟了才开玩笑。';
        return buildStageMessages({ mode: scene, settings, chatState: state, contactId: f.id, input, userLabel, now, clockInfo, ...{
            call: { input: 'say', rounds: [{ who: 'ta', text: '喂？' }, { who: 'env', text: '翻书声停了' }, { who: 'me', text: input }] },
            stay: { input: '第三章', stay: { what: id === 'life_stay_sleep' ? 'sleep' : 'study', goal: '第三章', minutes: 25,
                ...(id === 'life_stay_reply' && { reply: { minute: 9, doing: '起身去倒水', plan: [{ minute: 0, text: '补外套的扣子' }], said: [{ who: 'ta', text: '线头又找不着了。' }], texts: [input] } }) } },
            letter: { input: letterSignal({ userLabel, text: input }) },
            trip: { input: tripSignal({ userLabel, wish: '海边', items: ['旧相机', '一包糖'], span: 'day' }), mail: { past: ['- 山里的小站'], vars: { cards: 3, hours: 24 } } },
            heart: { story: { megaTail: '此前约在旧书店。', recent: [{ fm: { time: '傍晚', plot: '外面下起雨。' } }] } },
            diary: { input: diarySignal({ userLabel, mood: '有点累', weather: '小雨', text: input }) },
        }[scene] });
    case 'plaza': return commentRequest(settings,contact,{ card:{ author:'林屿',text:'回来的路上捡了一片银杏。' } },[]);
    case 'peek': return previewPeek(id, settings, { user: userLabel, charName: contact.name, archive });
    case 'clean': return buildCleanRequest({ settings, charName: contact.name, ...(id === 'card_clean_update'
        ? { sources: [{ title: '每楼摘要', content: input }], current: '## 联系人\n' + contact.name + '\n\n## 世界观\n旧书店：开在车站旁边。' }
        : { sources: [{ title: '角色描述', content: contact.personaCard || archive }, { title: '旧书店见闻', content: '林屿是旧书店隔壁花店的老板。\n' + input }], sections: STORY_SECTIONS }) });
    case 'summary':
        if (id === 'meet_digest') return buildTask(settings, 'summary', { source: tpl => tpl.raw(resolvePrompt(id, settings).user, { messagesText: archive }), task: tpl => tpl(id) }, names);
        return buildSummaryRequest(settings, { ...names, dateText: clockInfo.dateStr, messagesText: archive,
        ...(id === 'soft_summary_group' ? { group: true } : { relation: true, remember: true }) });
    case 'schedule':
        if (id === 'schedule_rewrite') return buildRewriteRequest(settings, { charName: contact.name, nowText: clockInfo.clock,
            recentChat: archive, agreements: '今晚在车站见', pendingList: '1. 书店还开着。' }, userLabel);
        return buildBatchRequest(contact, state, state, clockInfo, settings, { now, offlineHours: 24, compressed: id === 'schedule_compressed' });
    case 'feed': return buildFeedRequest(id === 'feed_npc_rules' ? { ...settings, feed: { ...settings.feed, npcLevel: 'normal' } } : settings,
        { archive, ...names, ...(id === 'feed_person_rules' && !personLevel(state.contacts, f.id, 'postAmount')
            ? { contacts: { [f.id]: { ...contact, postAmount: 'less' }, guest: { name: '林屿', postAmount: 'often' } }, people: [f.id, 'guest'] } : { contacts: state.contacts, people: [f.id] }), layer: id === 'feed_floor_task',
            ...((id.startsWith('feed_app') || id === 'feed_real_fit_app') && { feed: { apps: { weibo: { name: '暗网', about: '里面都是极客和黑客，说话带行话，没人用真名' } } } }),
            real: id.startsWith('feed_real') ? { mode: 'auto',
            items: [{ ref: 'F1', sourceLabel: '知乎热榜', title: '旧书集市开了', summary: '每周六上午' }] } : null });
    case 'draw': return buildDrawRequest(settings, { desc: '傍晚的站台，对着玻璃门拍的自己，围巾裹到下巴', name: contact.name, userName: userLabel,
        ...(id === 'draw_looks' ? { persona: contact.personaCard } : { looks: 'adult man, short black hair, grey eyes, thin silver glasses' }) });
    case 'weather': return buildWeatherRequest(settings, { day: clockInfo.dateStr, city: '临江', climateCity: '杭州' }, archive);
    }
    const common = {
        avatarChoices: { render: tpl => id === 'avatar_rules' && tpl('avatar_rules', { choices: '可选头像：小猫·左〔对方在用〕、小猫·右（与小猫·左成对）' }) },
        settings, chatState: state, contactId: f.id, now, clockInfo, userName: userLabel, userBatchIds: ['prompt-preview-input'],
        stickers: ['探出头'], poked: true, can: { mood: true, pat: true, bilingual: contact.bilingual ? contact.name : '' }, feedRound: settings.feed?.every ?? 1 };
    if (scene === 'group') {
        const guest = { id: 'preview-guest', name: '林屿' };
        Object.assign(thread, { kind: 'group', participantIds: [f.id, guest.id] });
        const feedState = { ...state, contacts: { ...state.contacts, [guest.id]: guest } }; // 成员单独设过的「多少」照样看得到
        const roster = groupRoster({ name: '车站见', participantIds: [f.id, guest.id] }, { ...state.contacts, [guest.id]: guest }, c => c.personaCard);
        const { dossier = dossierFor(state, contact) } = state.contacts[f.id];
        state.contacts[f.id] = { id: f.id, name: '车站见', kind: 'group', personaCard: roster, dossier, ...(['identity_head_group_quiet','peek_group_alarm','group_quiet_task','group_quiet_input'].includes(id) && { withUser: false }) };
        state.contacts[guest.id] = guest;
        state.threads[guest.id] = { ...createThread(guest.id), softSummaries: [{ diaryText: '小满托我留一束雏菊，说周五来拿。' }] };
        const { messages, meta } = buildChatMessages({ ...common, feedState, ...(id === 'peek_group_alarm' && {peekNotice:renderTemplate(resolvePrompt(id, settings).text,{name:'林屿'})}), ...(id === 'group_watch' && { userBatchIds: [] }), groupTask: { name: '车站见', roster } });
        return { messages, blocks: meta.blocks };
    }
    if (id === 'notebook_recall' && !thread.notebook.length) thread.notebook.push({ id: 'preview-note', category: '喜好', text: '爱找车站附近的旧书店。' });
    const { messages, meta } = buildChatMessages({ ...common, canMail: id === 'mail_chat_rules', peekNotice: id === 'peek_group_ask' ? renderTemplate(resolvePrompt(id, settings).text,{groupName:'车站见'}) : AFTER_IDS.includes(id) ? previewAfter(settings) : '',
        feedCandidates: [{ ref: 'F1', sourceLabel: '城南日报', title: '车站旁的旧书集市' }], allowSearch: true,
        recallIds: id === 'notebook_recall' ? thread.notebook.filter(note => !note.deleted).slice(0, 3).map(note => note.id) : undefined });
    return { messages, blocks: meta.blocks };
}
