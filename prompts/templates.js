// 提示词总目录：把 modules/ 下的分册合成一张表，供手机和设置页使用。
// 要改哪句话，去 modules/ 里对应的那一册；每条上面写着什么时候会用到、怎么调。
// - {{变量名}} 会在发送前换成实际内容，variables 里列的是这一条能用的变量。
// - 用户在手机里改过的版本存在设置里，优先于这里的默认文字。
import head from './modules/head.js';
import memory from './modules/memory.js';
import avatar from './modules/avatar.js';
import chat from './modules/chat.js';
import group from './modules/group.js';
import feed from './modules/feed.js';
import stage from './modules/stage.js';
import call from './modules/call.js';
import mail from './modules/mail.js';
import bond from './modules/bond.js';
import stay from './modules/stay.js';
import diary from './modules/diary.js';
import brain from './modules/brain.js';
import farmer from './modules/farmer.js';
import morning from './modules/morning.js';
import plaza from './modules/plaza.js';
import daily from './modules/daily.js';
import schedule from './modules/schedule.js';
import tidy from './modules/tidy.js';
import draw from './modules/draw.js';
import peek from './modules/peek.js';

export { default as PROMPT_LABELS } from './modules/labels.js';

/** 分册顺序就是设置页里的顺序：骨架在前，然后按场景排。 */
export const PROMPT_MODULES = Object.freeze([head, chat, avatar, bond, group, brain, farmer, morning, daily, stage, call, stay, mail, diary, feed, memory, schedule, tidy, draw, peek, plaza]
    .map(m => Object.freeze({ id: m.module, title: m.title, templates: Object.freeze(Object.keys(m.templates)) })));

const entries = [head, chat, avatar, bond, group, brain, farmer, morning, daily, stage, call, stay, mail, diary, feed, memory, schedule, tidy, draw, peek, plaza].flatMap(m =>
    Object.entries(m.templates).map(([id, template]) => [id, Object.freeze({ id, module: m.module, ...template })]));

export const PROMPT_TEMPLATES = Object.freeze(Object.fromEntries(entries));
export const PROMPT_IDS = Object.freeze(Object.keys(PROMPT_TEMPLATES));
if (PROMPT_IDS.length !== entries.length) throw new Error('提示词编号重复');
