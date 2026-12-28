// 空明手札 · 主屏默认怎么摆，以及 App 之外的快捷入口和小组件的名字。布局本身由内核收拾（src/ui/home-layout.js）。
import { cleanLayout } from '../../src/ui/home-layout.js';

export const DOCKED = ['list', 'diy']; // 底栏已有的不在页面里重复

const app = ref => ({ id: 'app-' + ref, kind: 'app', ref });
const act = ref => ({ id: 'act-' + ref, kind: 'act', ref });
/** 后来才有的卡：旧布局自动补一次，拿下来就不再补。 */
const NEWCOMERS = [{ id: 'read', kind: 'read' }, { id: 'heart', kind: 'heart' }];
export const DEFAULT_LAYOUT = {
    pages: [
        [{ id: 'today', kind: 'today' }, ...NEWCOMERS, app('my-info'), app('fruit-time'), app('moments'), app('weibo'), app('settings')],
        [{ id: 'calendar', kind: 'calendar' }, { id: 'days', kind: 'days' }, { id: 'weather', kind: 'weather' }, app('contacts'), act('peek'), app('mail'), app('diary'), act('meet'), app('schedule'), app('weather'), app('feats'), app('plaza')],
    ],
    off: [],
    offered: NEWCOMERS.map(item => item.kind),
};

/** 快捷入口：不是 App，点了直接办事。life = 只在自己的手机里有。 */
export const SHORTCUTS = {
    peek: { name: '查手机', icon: 'phone' },
    meet: { name: '线下模式', icon: 'meet', life: true },
    brain: { name: '主脑', icon: 'pen' },
    morning: { name: '今天的一页', icon: 'sun' },
};

export const WIDGETS = {
    today: ['今天', '谁发来消息、约定快到了、谁发了动态'],
    read: ['每日一读', '主脑每天挑一则新闻或小知识，每天请求一次模型'],
    heart: ['TA 的心声', '每天随机一位联系人没说出口的话，每天请求一次模型'],
    now: ['TA 此刻', 'TA 在做什么，点开就聊'],
    weather: ['天气', '你和 TA 两边的天气'],
    calendar: ['月历', '这个月，今天圈出来'],
    days: ['倒数日', '自己写一个日子，或跟着最近的纪念日'],
    note: ['便签', '随手写几句'],
    pick: ['帮我选', '写几个选项，点一下替你挑'],
};
export const DECOR = {
    photo: ['照片', '从相册挑一张贴上来'],
    sticker: ['贴图', '透明底的小图最好看'],
    words: ['一行字', '一句想天天看见的话'],
    gap: ['空格', '占住位置，把图标往后推'],
};
export const kindName = kind => (WIDGETS[kind] ?? DECOR[kind])?.[0] ?? '小组件';

export const layoutCodec = {
    validate: raw => !!raw && typeof raw === 'object' && !Array.isArray(raw),
    normalize: (raw, installed) => cleanLayout(raw, { fallback: DEFAULT_LAYOUT, newcomers: NEWCOMERS, frontApps: ['fruit-time'], apps: installed.filter(a => !a.hideFromHome && !DOCKED.includes(a.id)).map(a => a.id) }),
};
