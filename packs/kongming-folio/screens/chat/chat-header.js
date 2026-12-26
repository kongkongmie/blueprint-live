import { btn, esc, go, heading, icon } from '../../parts.js';
import { brainProfile } from '../brain.js';
import { callKey, inCall } from '../call.js';
import { inStay } from '../stay.js';
import { openBranches, openClearChat, perspectiveButton, togglePerspective, toggleWall } from '../chat-tools.js';
import { openTextSize } from '../diy.js';
import { faceOf, openGroupInfo, watchGroup } from '../groups.js';
import { openContactProfileSheet } from '../contact-profile.js';
import { personFace } from '../person-home.js';
import { nickBlock, nickTarget, openNickSheet } from '../nickname.js';
import { openPeek, peekEntry } from '../peek.js';
import { openCardCleanSheet, openProfileDeckSheet } from '../profile-deck.js';
import { run, showError, wire } from '../shared.js';

// 私聊顶部提示（跨卡 / 纯手机 / 借用主 API / 真实分享 / 设定偏重）收进 ··· 菜单，入口上只留小红点。
function chatNotes(data, v) {
    const costNote = v.enabled && v.costWarning ? `<div class="lv-note lv-chatnote">现在借用写正文的模型回信，会花正文的额度。</div>` : '';
    const originNote = v.contact?.isBrain ? '' : v.phoneOnly
        ? data.capabilities?.localTools ? '' : `<div class="lv-note lv-chatnote">纯手机好友，聊天不会写入正文。</div>`
        : (!v.inCurrentChat ? `<div class="lv-note lv-chatnote">TA 来自另一段故事（${esc(v.homeChat?.charName || '另一聊天')}）· 在这里聊的不会进当前正文，想用线下模式请切回那边</div>` : '');
    const searchPrompt = !data.capabilities?.localTools && v.needsSearchConsent
        ? `<div class="lv-note lv-chatnote lv-searchprompt"><span>打开「TA 会转真实网页」后，TA 会把网上看到的内容转给你</span>${btn('ask-search-consent', '看说明并打开', 'lv-link')}</div>`
        : '';
    const tokenTip = v.enabled && v.tokenGuide?.heavy
        ? `<div class="lv-note lv-chatnote lv-tokentip" role="status"><span>提示词偏长（约 ${v.tokenGuide.bodyTokens} tokens，不会自动裁剪）。想回复更快，可以精简设定</span>${!v.phoneOnly && v.tokenGuide.primaryAction === 'clean' ? btn('open-clean-tip', '整理设定', 'lv-link') : btn('open-deck-tip', '精简设定', 'lv-link')}${btn('dismiss-token-tip', '先这样', 'lv-link')}</div>`
        : '';
    return [originNote, searchPrompt, costNote, tokenTip].filter(Boolean);
}

const MEET = '<span class="lv-meetword"><span>线下</span><span>模式</span></span>'; // 窄屏叠成两行，给名字让地方
const fold = html => html.replace('class="', 'class="lv-fold ');

// 资料和透视一直留在顶栏。窄到放不下名字时，CSS 藏掉 .lv-fold（电话），「⋯」里补一个带字的。
const FOLDED = {
    call: () => '打电话',
};
function foldedKeys(button) {
    const win = button?.ownerDocument?.defaultView;
    const keys = [...(button?.closest?.('header')?.querySelectorAll('.lv-fold') ?? [])];
    return keys.filter(x => win.getComputedStyle(x).display === 'none')
        .map(x => btn(x.dataset.act, FOLDED[x.dataset.act](), 'lv-paperbtn')).join('');
}

export function topActions(page, v, c) {
    const { data, life, locked, select } = page;
    const m = v.meeting;
    const meetBtn = life ? btn('openmeet', icon('meet', 16) + MEET, 'lv-topact', '线下模式') : m.channel === 'offline'
        ? btn('offlinemeet', `${icon('meet', 16)}${MEET}`, 'lv-topact lv-topact-muted', '了解线下模式')
        : (m.active && !m.pending
            ? btn('part', `${icon('meet', 16)}散场`, 'lv-topact')
            : btn('openmeet', `${icon('meet', 16)}${m.pending ? '写入中…' : MEET}`, 'lv-topact', '线下模式'));
    const notes = c.kind === 'group' ? [] : chatNotes(data, v);
    page.noticeHTML = notes.join('');
    // 私聊和主脑有窄屏时收进「⋯」的键（.lv-fold），所以「⋯」一直要在。
    const more = v.enabled || notes.length || c.kind !== 'group' ? btn('chat-more', icon('more', 20) + (notes.length ? '<i class="lv-reddot" aria-hidden="true"></i>' : ''), 'lv-iconbtn lv-peek-more' + (notes.length ? ' lv-hasdot' : ''), notes.length ? '更多私聊操作（有提示）' : '更多私聊操作') : '';
    const eye = v.enabled && data.setPerspective ? perspectiveButton(c.perspective === true) : '';
    const canCall = v.enabled && life && data.call && c.kind !== 'group';
    const lifeGroup = life && c.kind === 'group';
    const topAct = locked() ? '' : c.isBrain ? btn('brain-profile', icon('persona', 19), 'lv-iconbtn lv-brain-link', '主脑资料') + (canCall ? fold(callKey()) : '') + eye + meetBtn + more : c.kind === 'group' ? (lifeGroup ? btn('group-info', icon('group', 19), 'lv-iconbtn', '群资料') + more : select.groupMore()) : `${btn('profile', icon('persona', 17), 'lv-iconbtn', '资料：人设、口吻与提示词预览')}${canCall ? fold(callKey()) : ''}${eye}${meetBtn}${more}`;
    return { topAct, lifeGroup };
}

export function chatHeading({ ctx, data, select, locked }, v, { c, name, lifeGroup, contactAvatar, people, topAct }) {
    const titleBlock = !locked() && !c.isBrain && c.kind !== 'group' && nickTarget(ctx)
        ? nickBlock(ctx, c, { tag: 'b', status: v.status.text }).html : '';
    return (select.header() ?? heading({ back: 'list', titleBlock, title: name, subtitle: c.isBrain ? '现实时间' : c.kind === 'group' ? `${c.participantIds.length} 位${lifeGroup ? '好友和你' : '联系人'}` : v.status.text, right: topAct, face: v.floor && !people ? personFace(c, contactAvatar, 'lv-byline-avatar') : `<span class="lv-byline-avatar">${faceOf(data, c)}</span>`, mode: ctx.theme.mode }));
}

export function resumeBanner({ meeting, data, id }) {
    return (meeting ? btn('resume-meet', '回到线下模式', 'lv-recap') : inCall(data, id) ? btn('call', icon('handset', 14) + '还在通话，点这里回去', 'lv-recap') : inStay(data, id) ? btn('stay-back', icon('stay', 15) + '还在一起待着，点这里回去', 'lv-recap') : '');
}

export function headerHandlers(page) {
    const { ctx, data, ui, id, ctl, select, editable, refreshBody } = page;
    const handlers = {
        'group-info': () => openGroupInfo(ctx, id, { onChange: () => refreshBody(), openMember: member => openContactProfileSheet(ctx, member, { onUpdated: () => refreshBody() }) }),
        'brain-profile': () => brainProfile(ctx),
        perspective: () => togglePerspective(ctx, id),
        wall: () => toggleWall(ctx, () => refreshBody()),
        'brain-first': async (_, b) => {
            b.disabled = true;
            try { await run(ctx, data.brain.sayFirst()); }
            catch (error) { ui.toast(error.message); }
            finally { b.disabled = false; }
        },
        nick: (_, button) => {
            const c = data.getContact(id);
            if (c && !c.isBrain && c.kind !== 'group') nickBlock(ctx, c, { tag: 'b', status: ctl.view().status.text, onSaved: () => refreshBody() }).handlers.nick(_, button);
        },
        profile: () => openContactProfileSheet(ctx, id, { onUpdated: () => refreshBody() }),
        call: () => ui.navigate(`chat/${id}/call`),
        'ask-search-consent': () => {
            const st = ctl.view().searchStatus;
            ui.sheet(
                `<h2>让 TA 转真实网页给你？</h2>`
                + `<p class="lv-note">${esc(st?.notice || '开启后，酒馆会定时读取知乎热榜、豆瓣小组、贴吧、虎扑等公开榜单，角色会挑几条转给你。聊天内容不会发出去。')}</p>`
                + `<div class="lv-sheetactions">${btn('close', '暂不开启', 'lv-paperbtn')}${btn('consent-search-ok', '同意并开启', 'lv-primary')}</div>`,
                {
                    ariaLabel: '真实网页说明',
                    wire: (s, close) => wire(s, {
                        'consent-search-ok': async () => {
                            try {
                                await data.consentRealSearch?.(true);
                                close();
                                ui.toast('已打开，TA 之后会转真实网页');
                                refreshBody();
                            } catch (e) { showError(ctx, e); }
                        },
                    }),
                },
            );
        },
        'chat-more': (_, button) => {
            const v = ctl.view();
            const group = v.contact?.kind === 'group';
            ui.sheet(`<h2>${v.contact?.isBrain ? '主脑' : group ? '群聊操作' : '私聊操作'}</h2>` + (page.noticeHTML ? `<div class="lv-chatnotes">${page.noticeHTML}</div>` : '')
                + (v.enabled && data.peek && !group ? peekEntry : '') + '<div class="lv-morelist">' + foldedKeys(button) + (group ? btn('watch', '看他们聊', 'lv-paperbtn') : '') + (v.contact?.isBrain && data.morning ? go('morning/brain', '今天的一页', 'lv-paperbtn') : '') + (v.contact?.isBrain && v.enabled ? go('moments/brain', '朋友圈', 'lv-paperbtn') + go('weibo/brain', '微博', 'lv-paperbtn') + go('mail', '信箱', 'lv-paperbtn') + go('diary/brain', '交换日记', 'lv-paperbtn') + go('schedule/brain', '日程', 'lv-paperbtn') + go('chat/brain/pages', '线下模式', 'lv-paperbtn') : '') + select.moreHTML()
                + (!group && !v.contact?.isBrain && nickTarget(ctx) ? btn('rename-nick', '改昵称', 'lv-paperbtn') : '') + (editable() ? btn('branches', `聊天分支${data.chatEdit.list(id).list.length ? ` · ${data.chatEdit.list(id).list.length} 条` : ''}`, 'lv-paperbtn') + btn('clear-chat', '清空聊天，重新开始', 'lv-paperbtn') : '') + btn('text-size', '字号', 'lv-paperbtn') + '</div>' + btn('close', '关闭', 'lv-link'), {
                ariaLabel: group ? '更多群聊操作' : '更多私聊操作',
                wire: s => wire(s, {
                    watch: () => { ui.closeSheet(); return watchGroup(ctx, id); },
                    ...select.moreHandlers,
                    peek: () => openPeek(ctx, id),
                    'rename-nick': () => openNickSheet(ctx, id, { onSaved: () => refreshBody() }),
                    branches: () => openBranches(ctx, id),
                    'clear-chat': () => openClearChat(ctx, id),
                    'text-size': () => openTextSize(ctx),
                    ...Object.fromEntries([...Object.keys(FOLDED), 'ask-search-consent', 'open-deck-tip', 'open-clean-tip', 'dismiss-token-tip'].map(op => [op, (...a) => { ui.closeSheet(false); return handlers[op](...a); }])),
                }),
            });
        },
        'open-deck-tip': () => openProfileDeckSheet(ctx, id, { onUpdated: () => refreshBody() }),
        'open-clean-tip': () => openCardCleanSheet(ctx, id, { onDone: () => { refreshBody(); openProfileDeckSheet(ctx, id, { onUpdated: () => refreshBody() }); } }),
        'dismiss-token-tip': () => ctl.act('dismissTokenTip'),
    };
    return handlers;
}
