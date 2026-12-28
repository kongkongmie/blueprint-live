import { canCallContact } from '../../../../src/apps/contacts-view.js';
import { btn, esc, heading, icon } from '../../parts.js';
import { brainProfile } from '../brain.js';
import { callKey, inCall } from '../call.js';
import { inStay } from '../stay.js';
import { togglePerspective, toggleWall } from '../chat-tools.js';
import { faceOf, openGroupInfo } from '../groups.js';
import { personFace } from '../person-home.js';
import { openCardCleanSheet, openProfileDeckSheet } from '../profile-deck.js';
import { run, showError, wire } from '../shared.js';

// 私聊顶部提示（跨卡 / 纯手机 / 借用主 API / 真实分享 / 设定偏重）收进 ··· 菜单，入口上只留小红点。
export function chatNotes(data, v, on = v.enabled) {
    const costNote = v.enabled && v.costWarning ? `<div class="lv-note lv-chatnote">现在借用写正文的模型回信，会花正文的额度。</div>` : '';
    const originNote = v.contact?.isBrain ? '' : v.phoneOnly
        ? data.capabilities?.localTools ? '' : `<div class="lv-note lv-chatnote">纯手机好友，聊天不会写入正文。</div>`
        : (!v.inCurrentChat ? `<div class="lv-note lv-chatnote">TA 来自另一段故事（${esc(v.homeChat?.charName || '另一聊天')}）· 在这里聊的不会进当前正文，想用线下模式请切回那边</div>` : '');
    const searchPrompt = on && !data.capabilities?.localTools && v.needsSearchConsent
        ? `<div class="lv-note lv-chatnote lv-searchprompt"><span>打开「TA 会转真实网页」后，TA 会把网上看到的内容转给你</span>${btn('ask-search-consent', '看说明并打开', 'lv-link')}</div>`
        : '';
    const tokenTip = on && v.tokenGuide?.heavy
        ? `<div class="lv-note lv-chatnote lv-tokentip" role="status"><span>提示词偏长（约 ${v.tokenGuide.bodyTokens} tokens，不会自动裁剪）。想回复更快，可以精简设定</span>${!v.phoneOnly && v.tokenGuide.primaryAction === 'clean' ? btn('open-clean-tip', '整理设定', 'lv-link') : btn('open-deck-tip', '精简设定', 'lv-link')}${btn('dismiss-token-tip', '先这样', 'lv-link')}</div>`
        : '';
    return [originNote, searchPrompt, costNote, tokenTip].filter(Boolean);
}

export function topActions(page, v, c) {
    const { data, life, locked } = page;
    const m = v.meeting;
    // 顶栏这一排都是素键：「线下」只有两个字，状态靠颜色分。
    const meetBtn = life ? btn('openmeet', '线下', 'lv-meetkey', '线下模式') : m.channel === 'offline'
        ? btn('offlinemeet', '线下', 'lv-meetkey lv-topact-muted', '了解线下模式')
        : (m.active && !m.pending
            ? btn('part', '散场', 'lv-meetkey lv-meetkey-on')
            : btn('openmeet', m.pending ? '写入中…' : '线下', m.pending ? 'lv-meetkey lv-meetkey-on' : 'lv-meetkey', '线下模式'));
    const notes = c.kind === 'group' ? [] : chatNotes(data, v, v.enabled && !locked() && !v.floor?.generating);
    const more = btn('chat-more', icon('more',20) + (notes.length ? '<i class="lv-reddot" aria-hidden="true"></i>' : ''), 'lv-iconbtn lv-peek-more' + (notes.length ? ' lv-hasdot' : ''), notes.length ? '聊天信息（有提示）' : '聊天信息');
    const lifeGroup = life && c.kind === 'group';
    const topAct = (locked() || v.floor?.generating || !v.enabled || c.kind === 'group' ? '' : meetBtn + (canCallContact(data,c) ? callKey() : '')) + more;
    return { topAct, lifeGroup };
}

/** 名字下面那行：忙着、出门、见面这些先写，TA 自己的状态接在后面，挤不下时省略的是后面；在线时只写状态。 */
const statusLine = ({ key, text, mood }) => !mood ? text : key === 'online' && text === '在线' ? mood : text + ' · ' + mood;

export function chatHeading({ ctx, data, select }, v, { c, name, lifeGroup, contactAvatar, topAct }) {
    return (select.header() ?? heading({ back: 'list', title: name, subtitle: c.isBrain ? v.status.mood || '现实时间' : c.kind === 'group' ? `${c.participantIds.length} 位${lifeGroup ? '好友和你' : '联系人'}` : statusLine(v.status), right: topAct, face: !c.isBrain && c.kind !== 'group' ? personFace(c, contactAvatar, 'lv-byline-avatar') : btn(c.isBrain ? 'brain-profile' : 'chat-more', faceOf(data,c), 'lv-byline-avatar', c.isBrain ? '主脑资料' : '群资料'), mode: ctx.theme.mode }));
}

export function resumeBanner({ meeting, data, id }) {
    return (meeting ? btn('resume-meet', '回到线下模式', 'lv-recap') : inCall(data, id) ? btn('call', icon('handset', 14) + '还在通话，点这里回去', 'lv-recap') : inStay(data, id) ? btn('stay-back', icon('stay', 15) + '还在一起待着，点这里回去', 'lv-recap') : '');
}

export function headerHandlers(page) {
    const { ctx, data, ui, id, ctl, refreshBody } = page;
    const handlers = {
        'group-info': () => openGroupInfo(ctx, id, { onChange: () => refreshBody(), openMember: member => ui.navigate('chat/' + member + '/profile') }),
        'brain-profile': () => brainProfile(ctx),
        perspective: () => togglePerspective(ctx, id),
        wall: () => toggleWall(ctx, () => refreshBody()),
        'brain-first': async (_, b) => {
            b.disabled = true;
            try { await run(ctx, data.brain.sayFirst()); }
            catch (error) { ui.toast(error.message); }
            finally { b.disabled = false; }
        },
        profile: () => ui.navigate('chat/' + id + '/profile'),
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
        'chat-more': () => ui.navigate('chat/' + id + '/info'),
        'open-deck-tip': () => openProfileDeckSheet(ctx, id, { onUpdated: () => refreshBody() }),
        'open-clean-tip': () => openCardCleanSheet(ctx, id, { onDone: () => { refreshBody(); openProfileDeckSheet(ctx, id, { onUpdated: () => refreshBody() }); } }),
        'dismiss-token-tip': () => ctl.act('dismissTokenTip'),
    };
    return handlers;
}
