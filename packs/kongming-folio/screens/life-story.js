// 空明手札 · 从某段剧情接着过：选聊天、确认、整理。选角色卡沿用 lives.js 的那一页。
import { chatTime, chatTimeText, cleanError, currentLife, lifeErrorText, previewText, probeStory, runClean, startStoryLife, storyPending, tokenText } from '../../../src/apps/life-view.js';
import { btn, esc, heading, portrait } from '../parts.js';
import { clearDraftIdentity, draftIdentity } from './identity.js';
import { offNote, wire } from './shared.js';

const PAGE = 50;
const flows = new WeakMap(); // data → 选到哪一步；切日夜、进全屏重画时不丢

const flowOf = data => flows.get(data) ?? flows.set(data, {}).get(data);
const note = (text, extra = '') => `<div class="lv-life-state"${extra}><p>${esc(text)}</p></div>`;

export function pickStoryCard(ctx, card) {
    Object.assign(flowOf(ctx.data), { card: { avatar: card.avatar, name: card.name, avatarUrl: card.avatarUrl }, chats: null, chat: null, limit: PAGE, probe: null });
    ctx.ui.navigate('start/story-chats');
}

/** 认得的子页返回 true；缺了前面的选择就交回选卡页。 */
export function storyScreen(el, ctx, route) {
    const flow = flowOf(ctx.data);
    if (route?.path === 'start/clean') cleanPage(el, ctx);
    else if (route?.path === 'start/story-chats' && flow.card) chatsPage(el, ctx, flow);
    else if (route?.path === 'start/story-confirm' && flow.card && flow.chat) confirmPage(el, ctx, flow);
    else return false;
    return true;
}

const shell = (ctx, back, title, cls, body) => `${heading({ back, title, mode: ctx.theme.mode })}<div class="lv-folio lv-scroll ${cls}">${offNote(ctx)}${body}</div>`;

function chatsPage(el, ctx, flow) {
    const { data, ui } = ctx;
    const { card } = flow;
    let error = null;
    let alive = true;
    ui.onLeave(() => { alive = false; });

    const row = (chat, index) => {
        const preview = previewText(chat.preview);
        const meta = [chatTimeText(chat.lastAt), `${chat.floorCount} 楼`].filter(Boolean);
        return btn(`pick:${index}`, `<b>${esc(chat.chatId)}</b><small>${meta.map(esc).join('<i aria-hidden="true">·</i>')}</small>${preview ? `<span>${esc(preview)}</span>` : ''}`, 'lv-story-chat');
    };
    const body = () => {
        if (error) return `<div class="lv-life-state"><p>聊天读取失败</p>${btn('retry', '再试一次', 'lv-paperbtn')}</div>`;
        if (!flow.chats) return note('正在读取聊天…', ' role="status"');
        if (!flow.chats.length) return note('和 TA 还没有聊天');
        const rest = flow.chats.length - flow.limit;
        return flow.chats.slice(0, flow.limit).map(row).join('') + (rest > 0 ? btn('more', `再看 ${Math.min(rest, PAGE)} 段`, 'lv-paperbtn lv-story-morechats') : '');
    };
    const paint = () => {
        const top = el.querySelector('.lv-scroll')?.scrollTop ?? 0;
        el.innerHTML = shell(ctx, 'start/story', card.name, 'lv-story-chats', body());
        const scroller = el.querySelector('.lv-scroll');
        if (scroller && top) scroller.scrollTop = top;
    };
    const load = async () => {
        error = null;
        paint();
        try {
            const chats = await data.listCardChats(card.avatar);
            if (flow.card !== card) return;
            flow.chats = [...chats].sort((a, b) => chatTime(b.lastAt) - chatTime(a.lastAt));
        } catch (e) { error = e; }
        if (alive) paint();
    };
    if (flow.chats) paint();
    else load();
    ui.onRefresh(paint);
    wire(el, {
        retry: load,
        more: () => { flow.limit += PAGE; paint(); },
        pick: index => {
            flow.chat = flow.chats[Number(index)];
            flow.probe = null;
            ui.navigate('start/story-confirm');
        },
    });
}

function confirmPage(el, ctx, flow) {
    const { data, ui } = ctx;
    const { card, chat } = flow;
    let alive = true;
    ui.onLeave(() => { alive = false; });

    const source = { avatar: card.avatar, chatId: chat.chatId, name: card.name };
    const estimate = () => {
        const probe = flow.probe;
        if (!ctx.isEnabled()) return '';
        if (probe?.error) return `<p class="lv-story-problem" role="alert">${esc(lifeErrorText(probe.error))}</p>`;
        return `<p class="lv-story-cost" role="status">${probe?.tokens ? `整理用量 <b>${tokenText(probe.tokens)}</b> token` : '正在估算用量…'}</p>`;
    };
    const actions = () => {
        const probe = flow.probe;
        if (probe?.error) {
            const code = probe.error.code;
            const main = code === 'SUBAPI_UNCONFIGURED' ? btn('connect', '去接模型', 'lv-primary')
                : code === 'STORY_EMPTY' ? btn('go:start/story-chats', '换一段', 'lv-primary') : btn('retry', '再试一次', 'lv-primary');
            return main + (code === 'SUBAPI_UNCONFIGURED' && ui.life?.needsStart() ? btn('go:start', '换个开局', 'lv-paperbtn') : '');
        }
        const off = probe?.tokens && ctx.isEnabled() && !flow.working ? '' : ' disabled';
        return `<button type="button" class="lv-btn lv-primary" data-act="begin"${off}>开始整理</button>`
            + `<button type="button" class="lv-btn lv-paperbtn" data-act="later"${off}>先进去，稍后再整理</button>`;
    };
    const paint = () => {
        const meta = [chatTimeText(chat.lastAt), `${chat.floorCount} 楼`].filter(Boolean).join(' · ');
        el.innerHTML = shell(ctx, 'start/story-chats', '接着过', 'lv-story-confirm',
            `<section class="lv-story-slip">${portrait({ id: card.avatar, name: card.name }, '', card.avatarUrl)}<h2>${esc(card.name)}</h2><p>${esc(chat.chatId)}</p><small>${esc(meta)}</small></section>`
            + `${estimate()}<div class="lv-story-actions">${actions()}</div><p class="lv-story-safe">原来的聊天不会改动</p>`);
    };
    const probe = () => {
        if (!ctx.isEnabled() || flow.probe) return;
        const task = flow.probe = {};
        task.done = probeStory(data, source).then(({ estimateId, estimate }) => Object.assign(task, { estimateId, tokens: estimate.inputTokens }), error => { task.error = error; });
    };
    const follow = () => {
        probe();
        paint();
        const task = flow.probe;
        if (task && !task.tokens && !task.error) task.done.then(() => { if (alive && flow.probe === task) paint(); });
    };
    const create = async clean => {
        if (flow.working || !flow.probe?.tokens) return;
        flow.working = true;
        const done = ui.busy('正在准备手机…');
        try {
            const lifeId = await startStoryLife(data, source, flow.probe.estimateId, draftIdentity(data));
            clearDraftIdentity(data);
            flows.delete(data);
            ui.life?.started();
            if (clean) {
                runClean(data, lifeId);
                ui.navigate('start/clean');
            } else ui.navigate('home');
        } catch (error) {
            ui.toast(lifeErrorText(error));
        } finally {
            flow.working = false;
            done();
        }
    };
    follow();
    ui.onRefresh(follow);
    wire(el, {
        retry: () => { flow.probe = null; follow(); },
        // 回来时要重新估算；选好的角色卡和聊天还记在 flow 里。
        connect: () => { flow.probe = null; ui.navigate('settings/api/story-confirm'); },
        begin: () => create(true),
        later: () => create(false),
    });
}

function cleanPage(el, ctx) {
    const { data, ui } = ctx;
    const lifeId = currentLife(data)?.lifeId;
    let alive = true;
    ui.onLeave(() => { alive = false; });
    const leave = path => queueMicrotask(() => { if (alive) ui.navigate(path); });
    if (!lifeId) return leave('lives');

    const paint = () => {
        const status = storyPending(data, lifeId);
        if (!status) return leave('home');
        let body;
        if (status.phase === 'running') {
            body = `<div class="lv-story-progress" role="status"><i aria-hidden="true"></i><h2>${status.progress === 'saving' ? '正在保存' : '正在读这段剧情'}</h2></div>`
                + `<div class="lv-story-actions">${btn('go:home', '先进去', 'lv-primary')}${btn('cancel', '取消整理', 'lv-paperbtn')}</div>`;
        } else {
            // 内核没记下的失败（没接线路、总开关关着）只在本页这次运行里有。
            const thrown = cleanError(data, lifeId);
            const code = thrown?.code ?? status.error;
            const unset = code === 'SUBAPI_UNCONFIGURED';
            const connect = unset && !data.getTransportStatus().backgroundAllowed;
            // 线路已经接好时，上一次「没接好」的报错就不再挂着。
            const problem = status.phase === 'cancelled' ? '已停止'
                : unset && !connect ? '' : thrown || status.phase === 'failed' ? lifeErrorText(thrown ?? { code }) : '';
            const gone = code === 'CONTACT_MISSING';
            const label = problem ? '再试一次' : '开始整理';
            const run = gone ? '' : connect ? btn('connect', '去接模型', 'lv-primary') : `<button type="button" class="lv-btn lv-primary" data-act="begin"${ctx.isEnabled() ? '' : ' disabled'}>${label}</button>`;
            body = `<section class="lv-story-slip"><h2>${esc(problem || '剧情还没整理')}</h2></section>`
                + (problem ? '' : `<p class="lv-story-cost">整理用量 <b>${tokenText(status.estimate?.inputTokens)}</b> token</p>`)
                + `<div class="lv-story-actions">${run}${btn('go:home', '先进去', 'lv-paperbtn')}</div>`;
        }
        el.innerHTML = shell(ctx, 'home', '整理剧情', 'lv-story-clean', body);
    };
    paint();
    ui.onRefresh(paint);
    ctx.on?.('lifeStory:clean', state => { if (alive && state.lifeId === lifeId) paint(); });
    wire(el, {
        begin: () => { runClean(data, lifeId).then(() => { if (alive) paint(); }); paint(); },
        cancel: () => data.lives.cancelStoryClean(lifeId),
        connect: () => ui.navigate('settings/api/clean'),
    });
}
