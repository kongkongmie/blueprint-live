import { plaza } from './screens/plaza/index.js';
// 空明手札 · 屏幕聚合入口：按功能拆分的单屏模块均位于 screens/ 目录，这里统一聚合保持对外兼容。
import { feedScreen } from './screens/feed.js';
import { fruitTime } from './screens/fruit-time.js';
import { feats } from './screens/feats.js';
import { feedNotice } from '../../src/apps/feed-view.js';
import { watchIncoming } from './screens/call.js';
import { chat } from './screens/chat.js';
import { myInfo } from './screens/my-info.js';
import { contacts } from './screens/contacts.js';
import { diary } from './screens/diary.js';
import { diy } from './screens/diy.js';
import { drawScreen } from './screens/draw.js';
import { home } from './screens/home.js';
import { list } from './screens/list.js';
import { eavesdrop } from './screens/eavesdrop.js';
import { morning } from './screens/morning.js';
import { mail, watchMail } from './screens/mail.js';
import { lives, start } from './screens/lives.js';
import { lock } from './screens/lock.js';
import { privacyLock } from './screens/privacy-lock.js';
import { meetSheetHook } from './screens/meet-sheet.js';
import { schedule } from './screens/schedule.js';
import { promptLayout } from './screens/prompt-layout.js';
import { requestLog } from './screens/request-log.js';
import { settings } from './screens/settings.js';
import { splitTime, wire } from './screens/shared.js';
import { weather } from './screens/weather.js';
import { wizard } from './screens/wizard.js';

export { splitTime, wire };

const pages = {
    moments: feedScreen, weibo: feedScreen,
    lock, privacyLock,
    home,
    list,
    eavesdrop,
    contacts,
    'my-info': myInfo,
    chat,
    meet: chat,
    weather,
    schedule,
    mail,
    diary,
    draw: drawScreen,
    morning,
    settings,
    'prompt-layout': promptLayout,
    'request-log': requestLog,
    diy,
    feats,
    'fruit-time': fruitTime,
    plaza,
    wizard,
    start,
    lives,
};

// 跟随页面生命周期订阅，只提示，不抢焦点或重画正在填写的表单。
export const screens = { meetSheet: meetSheetHook };
for (const [id, paint] of Object.entries(pages)) {
    screens[id] = (el, ctx, route) => {
        if (ctx.data.feed && ctx.ui.onLeave) ctx.ui.onLeave(ctx.data.feed.onChange(event => {
            const notice = feedNotice(event, ctx.data.getContacts?.());
            if (notice && ctx.isEnabled()) ctx.ui.toast(notice);
        }));
        const gone = id === 'chat' && /\/feed\/(p\d+)$/.exec(route.path ?? '')?.[1];
        if (gone && ctx.data.feed?.snapshot() && !ctx.data.feed.snapshot().posts.some(p => p.id === gone)) {
            ctx.ui?.toast?.('这条动态已经不在当前剧情里了');
        }
        if (id !== 'lock' && id !== 'privacyLock') { watchIncoming(ctx); watchMail(ctx, route); }
        return paint(el, ctx, route);
    };
}
