// 手机成就的名单。加一枚就在 FEATS 里加一行，别处不用动。
//   [分组, 编号, 名字, 条件, 级别 1铜 2银 3金 4白金, 数哪一项, 数到几（默认 1）, 听哪个事件]
// 「数哪一项」相同的几行共用一个数。「听哪个事件」写 [事件名, 判断函数]，事件来了且判断为真就加一；同一项只写一次。
// 不写事件的，由 feats.js 从消息里数，或由发生的地方 bus.emit('feats:did', { act: '这一项的名字' })。
// 例子看「见字如面」那一行。
// 编号写进存档，定了就别改；名字和条件随时能改。

export const TIERS = ['', '铜', '银', '金', '白金'];
export const GROUPS = [['first', '第一次'], ['often', '常来常往'], ['itch', '手欠'], ['secret', '秘密']];

const posted = e => ['post', 'repost'].includes(e.op) && e.result?.app === 'moments';
const commented = e => ['comment', 'reply'].includes(e.op) && !!e.result;

export const FEATS = [
    ['first', 'hello', '滴', '发出第一条消息', 1, 'sent'],
    ['first', 'reply', '已读，且回', '收到第一条回信', 1, 'reply'],
    ['first', 'photo', '有图有真相', '发出第一张图片', 1, 'image'],
    ['first', 'packet', '收钱不手软', '收到第一个红包', 1, 'packet'],
    ['first', 'kept', '说到做到', '第一个约定完成', 1, 'kept', 1, ['agreement:changed', e => e.state === 'fulfilled']],
    ['first', 'meet', '屏幕之外', '第一次从手机进线下模式', 1, 'meet', 1, ['meet:started']],
    ['first', 'moment', '广而告之', '发第一条朋友圈', 1, 'moment', 1, ['feed:changed', posted]],
    ['first', 'alt', '换个马甲', '开第一个微博小号', 1, 'alt', 1, ['feed:changed', e => e.op === 'alt' && Array.isArray(e.result?.told)]],
    ['first', 'oops', '手比脑子快', '第一次撤回消息', 1, 'retract'],
    ['first', 'letter', '见字如面', '收到第一封信', 1, 'letter', 1, ['arrival:landed', e => e.kind === 'letter']],
    ['first', 'postcard', '到此一游', '收到第一张明信片', 1, 'postcard', 1, ['arrival:landed', e => e.kind === 'postcard']],
    ['first', 'stay', '谁也没先走', '第一次一起待满一段', 1, 'stay'],
    ['first', 'diary', '作业发下来了', '第一次收回写满的交换日记', 1, 'diary', 1, ['arrival:landed', e => e.kind === 'diary' && !!e.msgId]],
    ['first', 'maker', '你好，造物', '第一次和主脑说话', 1, 'brain'],
    ['first', 'morning', '早读课', '第一次翻开「今天的一页」', 1, 'morning'],

    ['often', 'sent100', '话匣子', '发出 100 条消息', 1, 'sent', 100],
    ['often', 'sent1000', '流量刺客', '发出 1000 条消息', 2, 'sent', 1000],
    ['often', 'sent5000', '键盘磨平了', '发出 5000 条消息', 3, 'sent', 5000],
    ['often', 'sent20000', '手机长在手上', '发出 20000 条消息', 4, 'sent', 20000],
    ['often', 'close500', '置顶的人', '和同一个人来往 500 条', 2, 'closest', 500],
    ['often', 'close3000', '聊天记录舍不得删', '和同一个人来往 3000 条', 3, 'closest', 3000],
    ['often', 'circle', '通讯录有点挤', '和 10 个人各聊过 20 条', 2, 'circle', 10],
    ['often', 'stay10', '一小篮果实', '完整陪伴收获 10 颗果实', 2, 'stay', 10],
    ['often', 'stay30', '丰收日', '完整陪伴收获 30 颗果实', 3, 'stay', 30],
    ['often', 'stay100', '自己的果园', '完整陪伴收获 100 颗果实', 4, 'stay', 100],
    ['often', 'meet10', '不止在屏幕里', '进线下模式 10 次', 2, 'meet', 10],
    ['often', 'days', '一百个日子', '在 100 个不同的日子打开过手机，不用连续', 3, 'days', 100],

    ['itch', 'poke', '戳戳怪', '拍一拍或戳一戳 30 次', 1, 'poke', 30],
    ['itch', 'retract20', '你撤回了什么', '累计撤回 20 条', 1, 'retract', 20],
    ['itch', 'comment', '前排围观', '评论朋友圈或微博 20 次', 1, 'comment', 20, ['feed:changed', commented]],
    ['itch', 'sticker', '斗图选手', '发 50 个表情', 1, 'sticker', 50],
    ['itch', 'gift', '散财童子', '发出 10 个红包或转账', 2, 'gift', 10],
    ['itch', 'face', '今天也换头像', '自己的头像换 10 次', 1, 'face', 10],
    ['itch', 'wallpaper', '墙纸收藏家', '主屏壁纸换 10 次', 1, 'wallpaper', 10],
    ['itch', 'peek', '就看一眼', '查手机 1 次', 1, 'peek', 1, ['peek:changed', e => e.op === 'generate']],
    ['itch', 'peek20', '我真的只看一眼', '查手机 20 次', 2, 'peek', 20],

    ['secret', 'night', '还不睡', '凌晨 3 点到 5 点发消息', 1, 'night'],
    ['secret', 'caught', '被抓包', '查手机时被 TA 察觉', 1, 'caught'],
    ['secret', 'unmasked', '掉马现场', '小号被认出来', 2, 'unmasked'],
    ['secret', 'mind', '读心术', '透视开着聊满 50 条', 2, 'mind', 50],
    ['secret', 'wall', '墙那边的人', '第一次打开破墙模式', 1, 'wall'],
    ['secret', 'branch', '平行世界', '从某句话开出 3 条分支', 2, 'branch', 3],
    ['secret', 'reunion', '好久不见', '隔 30 天再找同一个人', 2, 'reunion'],
    ['secret', 'again', '从头来过', '清空一次聊天后，又去找了 TA', 1, 'again'],
].map(([group, id, name, how, tier, count, goal = 1, on]) => Object.freeze({ group, id, name, how, tier, count, goal, on }));
