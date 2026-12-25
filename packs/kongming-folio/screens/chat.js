// 空明手札 · 单聊：把聊天画出来。发送流程在 src/apps/chat-flow.js，消息与约定的数据在 chat-controller.js。
import { createChatFlow, isBatching } from '../../../src/apps/chat-flow.js';
import { onLongPress } from '../../../src/ui/long-press.js';
import { brainProfile, brainWelcome } from './brain.js';
import { callKey, callPage, inCall, openCallRecord } from './call.js';
import { inStay, openStayForm, openStayRecord, stayCard, stayPage } from './stay.js';
import { saveCallMe } from './identity.js';
import { openLocationPanel } from './location-panel.js';
import { backdrop } from './backgrounds.js';
import { imageFields, imageGuide, previewPhoto, wireCamera } from './image-panel.js';
import { chooseSave, importHint } from './saves.js';
import { experienceCapsule, openExperience, placeExperiences } from './experiences.js';
import { createMessageSelect } from './message-select.js';
import { branchFrom, openBranches, openClearChat, perspectiveButton, togglePerspective, toggleWall, wallBar } from './chat-tools.js';
import { safeHttpUrl } from '../../../src/apps/kit.js';
import { createChatController } from '../../../src/apps/chat-controller.js';
import { agreementCandidateCard, agreementPin, btn, empty, esc, go, heading, icon, messageBubble, portrait, sticker, timeSeparator, typingIndicator } from '../parts.js';
import { openTextSize } from './diy.js';
import { mailTools, openDepart } from './mail.js';
import { groupSpeakers, openPersonHome, personFace } from './person-home.js';
import { openContactProfileSheet, openContactStickerPacksSheet, openOfflineMeetSheet } from './contact-profile.js';
import { photoActions } from './draw.js';
import { openMeetSheet } from './meet-sheet.js';
import { openPeek, peekEntry } from './peek.js';
import { openCardCleanSheet, openProfileDeckSheet } from './profile-deck.js';
import { faceOf, openGroupInfo, watchGroup } from './groups.js';
import { openRound, roundEntry, roundLine } from './round.js';
import { openShareReaderSheet } from './share-reader.js';
import { run, showError, wire } from './shared.js';

const tools = { stickers: '表情', image: '图片', voice: '语音', transfer: '转账', redpacket: '红包', location: '位置', link: '链接', share: '分享卡片' };
const panel = Object.entries(tools).map(([key, title]) =>
    btn(key === 'stickers' ? key : 'rich:' + key, icon(key === 'stickers' ? 'smile' : key, 23) + title, 'lv-tool')).join('');

function openRichForm(ctx, id, kind, guided = false, batch = false) {
    if (kind === 'location') return openLocationPanel(ctx, id);
    if (kind === 'image' && !guided && imageGuide(ctx, () => openRichForm(ctx, id, kind, true, batch))) return;
    const field = (name, title, attrs = '') => `<label class="lv-field">${title}<input name="${name}" autocomplete="off" ${attrs}></label>`;
    const area = (name, title) => `<label class="lv-field">${title}<textarea name="${name}" rows="3" required></textarea></label>`;
    const amount = field('amount', kind === 'transfer' ? '金额' : '金额（选填）', 'inputmode="decimal"');
    const forms = {
        image: kind === 'image' ? imageFields(ctx.data.imageDelivery()) : '',
        voice: area('text', '语音内容') + field('seconds', '秒数（留空按字数估算）', 'inputmode="numeric"'),
        transfer: amount + field('note', '备注', 'required'),
        redpacket: field('note', '备注', 'required') + amount,
        link: field('url', '网址（与标题至少填一项）', 'inputmode="url"') + field('title', '标题') + field('desc', '一句描述'),
        share: '<label class="lv-field">应用<select name="app"><option>小红书</option><option>微博</option><option>外卖</option><option>自定义</option></select></label>'
            + '<div data-custom hidden>' + field('custom', '应用名', 'maxlength="20"') + '</div>' + field('title', '标题', 'required') + area('body', '正文'),
    };
    const hint = ['transfer', 'redpacket'].includes(kind) ? '<p class="lv-note">仅作聊天记录，不影响钱包和正文余额。</p>' : '';
    ctx.ui.sheet(`<form class="lv-richform"><h2>${tools[kind]}</h2>${hint}${forms[kind]}<div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">${batch ? '加入待发送' : '发送'}</button></div></form>`, {
        ariaLabel: tools[kind],
        wire: (sheet, close) => {
            const form = sheet.querySelector('form');
            const submit = form.querySelector('[type=submit]');
            if (kind === 'image') wireCamera(form, form.elements.file);
            form.onchange = () => {
                if (kind === 'image') previewPhoto(form);
                if (kind === 'share') form.querySelector('[data-custom]').hidden = form.elements.app.value !== '自定义';
            };
            form.onkeydown = e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.tagName === 'TEXTAREA') {
                    e.preventDefault();
                    form.requestSubmit();
                }
            };
            form.onsubmit = async e => {
                e.preventDefault();
                if (submit.disabled) return;
                const fields = Object.fromEntries(new FormData(form));
                if (fields.app === '自定义') fields.app = fields.custom;
                if (!fields.file?.size) delete fields.file;
                if (kind === 'image' && !fields.file && !fields.desc.trim()) return ctx.ui.toast('请选择图片或写一句描述');
                submit.disabled = true;
                try {
                    const draft = await ctx.data.queueDraft(id, { kind, ...fields });
                    if (sheet.isConnected) close();
                    if (fields.file && !draft.src) ctx.ui.toast('图片没传上去，先用文字描述代替');
                } catch (error) {
                    submit.disabled = false;
                    showError(ctx, error);
                }
            };
        },
    });
}

// 再绘同一路由时，已发送或取消的帖子不能重新夹入。
const clearedPosts = new WeakSet();
import { lifePage, memoryCard, watchWeather } from './life-meet.js';

const lastRead = new WeakMap();
export function chat(el, ctx, route) {
    const { data, ui } = ctx;
    const id = route.contact;
    if (data.floor?.status?.().unsupportedGroup) {
        el.innerHTML = heading({ back: 'list', title: '群聊', mode: ctx.theme.mode })
            + empty({ title: '同层手机暂不支持酒馆原生群聊', desc: '请在单人正文的手机通讯录中发起群聊。' });
        wire(el, {});
        return;
    }
    const life = id !== 'brain' && data.context?.get?.().type === 'life' && data.lifeMeet;
    const cards = new Map();
    let meeting;
    if (life && id) {
        const [, , sub, ref] = route.path.split('/');
        if (sub === 'pages') {
            wire(el, {});
            const saved = lastRead.get(data);
            const card = ref && (data.getMessages(id).find(m => m.id === ref) ??
                (saved?.lifeId === data.context.get().lifeId && saved.contact === id ? saved.card : null));
            if (ref && (card?.id !== ref || !card.capsule?.candidates)) return ui.navigate('chat/' + id);
            return lifePage(el, ctx, id, card);
        }
        if (sub === 'call' && data.isEnabled()) return callPage(el, ctx, id);
        if (sub === 'stay' && data.isEnabled()) return stayPage(el, ctx, id);
        watchWeather(el, ctx);
        let gone = false;
        ui.onLeave(() => { gone = true; });
        data.lifeMeet.status().then(status => {
            if (gone || !status.sessionId || status.lifeId !== data.context.get().lifeId) return;
            meeting = status;
            compose.hidden = true;
            compose.inert = true;
            refreshBody();
        }).catch(() => {});
    }
    const locked = () => {
        if (meeting) return true;
        const f = data.floor?.status?.();
        return f?.unsupportedGroup || f?.historical || (f?.gated && f.readOnly);
    };
    if (!id) {
        el.innerHTML = `${heading({ back: 'list', title: '单聊', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll">${empty({ title: '还没有聊天对象', desc: '先在通讯录加一位朋友。', actionHTML: go('contacts', '打开通讯录', 'lv-paperbtn') })}</div>`;
        wire(el, {});
        return;
    }
    let refreshBody = () => {};
    let experiences = []; // 本次画出来的经历胶囊，点击时按它自带的锚点找楼
    let noticeHTML = '';
    const postId = !clearedPosts.has(route) && /\/feed\/(p\d+)$/.exec(route.path)?.[1];
    let post = postId && data.feed.list().find(p => p.id === postId && p.author.contactId === id);
    function clearPost() {
        post = null;
        clearedPosts.add(route);
        attachment?.replaceChildren();
    }
    // 沿用聊天控制器的引用、重试、草稿清理；只给下一句文字附上帖子。
    let attaching = false;
    const attach = send => async (thread, payload) => {
        if (!post || !payload.text?.trim()) return send(thread, payload);
        if (attaching) throw new Error('正在附上这条动态，请稍候');
        attaching = true;
        try {
            const result = await send(thread, { ...payload, feedPostId: post.id });
            clearPost();
            return result;
        } finally { attaching = false; }
    };
    const chatData = post ? { ...data, queueDraft: attach(data.queueDraft), commitDrafts: attach(data.commitDrafts) } : data;
    const ctl = createChatController(chatData, id, { onChange: why => ui.refreshChat?.(why) });
    ui.onLeave(() => ctl.dispose());
    const batching = () => isBatching(data);
    ctl.act('read');
    const select = createMessageSelect(ctx, { el, id, refresh: () => refreshBody() });

    // 私聊顶部提示（跨卡 / 纯手机 / 借用主 API / 真实分享 / 设定偏重）收进 ··· 菜单，入口上只留小红点。
    const chatNotes = v => {
        const costNote = v.enabled && v.costWarning ? `<div class="lv-note lv-chatnote">现在借用写正文的模型回信，会花正文的额度。</div>` : '';
        const originNote = v.phoneOnly
            ? data.capabilities?.localTools ? '' : `<div class="lv-note lv-chatnote">纯手机好友 · 和正文没有关系，点右上角可以改 TA 的人设</div>`
            : (!v.inCurrentChat ? `<div class="lv-note lv-chatnote">TA 来自另一段故事（${esc(v.homeChat?.charName || '另一聊天')}）· 在这里聊的不会进当前正文，想见面请切回那边</div>` : '');
        const searchPrompt = !data.capabilities?.localTools && v.needsSearchConsent
            ? `<div class="lv-note lv-chatnote lv-searchprompt"><span>打开「TA 会转真实网页」后，TA 会把网上看到的内容转给你</span>${btn('ask-search-consent', '看说明并打开', 'lv-link')}</div>`
            : '';
        const tokenTip = v.enabled && v.tokenGuide?.heavy
            ? `<div class="lv-note lv-chatnote lv-tokentip" role="status"><span>提示词偏长（约 ${v.tokenGuide.bodyTokens} tokens，不会自动裁剪）。想回复更快，可以精简设定</span>${!v.phoneOnly && v.tokenGuide.primaryAction === 'clean' ? btn('open-clean-tip', '整理设定', 'lv-link') : btn('open-deck-tip', '精简设定', 'lv-link')}${btn('dismiss-token-tip', '先这样', 'lv-link')}</div>`
            : '';
        return [originNote, searchPrompt, costNote, tokenTip].filter(Boolean);
    };
    const bodyHTML = v => {
        const c = v.contact;
        if (!c) return heading({ back: 'list', title: '联系人不存在' });
        const name = c.remark || c.name;
        const contactAvatar = data.getContactAvatar?.(c.id) ?? '';
        const userAvatar = data.getUserProfile?.()?.avatar ?? '';
        const m = v.meeting;
        const meetBtn = life ? btn('openmeet', icon('meet', 16) + '去见面', 'lv-topact') : m.channel === 'offline'
            ? btn('offlinemeet', `${icon('meet', 16)}${esc(m.actionLabel)}`, 'lv-topact lv-topact-muted', '看看怎么线下见面')
            : (m.active && !m.pending
                ? btn('part', `${icon('meet', 16)}散场`, 'lv-topact')
                : btn('openmeet', `${icon('meet', 16)}${m.pending ? '写入中…' : '去见面'}`, 'lv-topact', '去见面'));
        const notes = c.kind === 'group' ? [] : chatNotes(v);
        noticeHTML = notes.join('');
        const more = v.enabled || notes.length ? btn('chat-more', icon('more', 20) + (notes.length ? '<i class="lv-reddot" aria-hidden="true"></i>' : ''), 'lv-iconbtn lv-peek-more' + (notes.length ? ' lv-hasdot' : ''), notes.length ? '更多私聊操作（有提示）' : '更多私聊操作') : '';
        const eye = v.enabled && data.setPerspective ? perspectiveButton(c.perspective === true) : '';
        const canCall = v.enabled && life && data.call && c.kind !== 'group';
        const lifeGroup = life && c.kind === 'group';
        const topAct = locked() ? '' : c.isBrain ? btn('brain-profile', icon('persona', 19), 'lv-iconbtn lv-brain-link', '主脑资料') + eye + more : c.kind === 'group' ? (lifeGroup ? btn('group-info', icon('group', 19), 'lv-iconbtn', '群资料') + more : select.groupMore()) : `${btn('profile', icon('persona', 17), 'lv-iconbtn', '资料：人设、口吻与提示词预览')}${canCall ? callKey() : ''}${eye}${meetBtn}${more}`;
        const people = c.kind === 'group' ? groupSpeakers(data, lifeGroup ? data.getContacts().map(p => p.id) : c.participantIds) : null;
        // 群聊不放经历胶囊：约定与见面都是私下的记录。
        experiences = v.floor && c.kind !== 'group' ? data.experiences?.list(c.id) ?? [] : [];
        const canSettle = v.enabled && (!v.floor || (!v.floor.generating && !v.floor.readOnly && !v.floor.historical)) && !locked();
        const slots = placeExperiences(v.items, experiences);
        const capsuleAt = at => slots.has(at) ? experienceCapsule(experiences[slots.get(at)], slots.get(at)) : '';
        const messageHTML = it => {
            if (it.type === 'sep') return timeSeparator(it.label);
            if (it.type === 'archive_sep') return `<div class="lv-archive-divider"><span>${esc(it.label)}</span></div>`;
            if (life && it.msg?.capsule?.candidates) { cards.set(it.msg.id, it.msg); return memoryCard(ctx, it.msg, el); }
            if (it.msg?.kind === 'stay') return stayCard(it.msg);
            if (people && !it.mine) {
                const { label, face } = people(it.msg);
                return messageBubble({ ...it, msg: { ...it.msg, speaker: label } }, { peerFace: face, contact: c, canSettle, draw: data.draw });
            }
            const peerFace = v.floor && !it.mine && !it.continued ? personFace(c, contactAvatar) : '';
            return messageBubble(it, { peerFace, contact: c, contactAvatar, userAvatar, perspective: c.perspective === true, canSettle, canCall: !!life && c.kind !== 'group', draw: data.draw });
        };
        const pickRow = select.rows();
        const marks = !select.active() && data.rounds && data.getSettings().rules?.showRounds !== false ? data.rounds.marks(id) : {};
        // 还在一条条冒出来的这一轮先不写，等说完再落在最后一条下面
        const lastTurn = v.typing && v.items.findLast(it => it.msg && !it.mine)?.msg.turnId;
        const roundOf = it => (it.msg && marks[it.msg.id] && !(lastTurn && it.msg.turnId === lastTurn) ? roundLine(it.msg.id, marks[it.msg.id]) : '');
        const items = v.items.map((it, at) => capsuleAt(at) + pickRow(it, messageHTML(it)) + roundOf(it)).join('') + capsuleAt(v.items.length);
        const arch = v.archive ?? { hasMore: false, loadedShards: 0, remainingCount: 0, loading: false, error: '' };
        const archiveBar = arch.hasMore
            ? `<div class="lv-archive-bar">${arch.loading
                ? '<button type="button" class="lv-btn lv-paperbtn lv-archive-more" data-act="load-more" disabled>正在读取更早记录…</button>'
                : btn('load-more', `查看更早（还有 ${arch.remainingCount} 条）`, 'lv-paperbtn lv-archive-more')}${arch.error ? `<div class="lv-archive-err" role="status">${esc(arch.error)}</div>` : ''}</div>`
            : (arch.loadedShards > 0 ? `<div class="lv-archive-bar"><span class="lv-archive-end">已到最早记录（共加载 ${arch.loadedShards} 段归档 · 只读）</span></div>` : '');
        const notice = !v.enabled ? '' : (v.error ? `<div class="lv-errorline" role="status">${esc(v.error.message)}${v.error.hint ? `<small class="lv-errorhint">${esc(v.error.hint)}</small>` : ''}${v.error.kind === 'timeout' ? ` ${go('settings/model', '检查模型', 'lv-link')}` : ''}${v.error.kind === 'unconfigured' ? ` ${go('settings/model', '检查模型', 'lv-link')}` : ''}</div>` : '');
        const unconfigured = v.enabled && !v.transport.configured ? data.capabilities?.localTools ? '<div class="lv-note lv-chatnote"><button class="lv-btn lv-link" data-local-book="lines">先接好模型，TA 才能回你</button></div>' : `<div class="lv-note lv-chatnote">还没接模型，消息发出去 TA 也收不到。${go('settings/model', '去接模型', 'lv-link')}</div>` : '';
        const pokeBar = v.enabled && v.isQuietPresence
            ? `<div class="lv-poke-bar lv-chatnote"><span>${c.presence === 'asleep' ? '对方可能睡了，消息会等 TA 醒来再回' : '对方在忙，消息会等 TA 有空再回'}</span>${btn('poke', '戳一戳', 'lv-paperbtn')}</div>`
            : '';
        return (select.header() ?? heading({ back: 'list', title: name, subtitle: c.isBrain ? '现实时间' : c.kind === 'group' ? `${c.participantIds.length} 位${lifeGroup ? '好友和你' : '联系人'}` : v.status.text, right: topAct, face: v.floor && !people ? personFace(c, contactAvatar, 'lv-byline-avatar') : `<span class="lv-byline-avatar">${faceOf(data, c)}</span>`, mode: ctx.theme.mode }))
            + (meeting ? btn('resume-meet', '回到见面', 'lv-recap') : inCall(data, id) ? btn('call', icon('handset', 14) + '还在通话，点这里回去', 'lv-recap') : inStay(data, id) ? btn('stay-back', icon('stay', 15) + '还在一起待着，点这里回去', 'lv-recap') : '')
            + importHint(data, id) + agreementPin(v.pin) + unconfigured + pokeBar
            + (m.active && !m.pending ? btn('recap', `查看带进正文的近况 ${icon('right', 13)}`, 'lv-recap') : '')
            + `${backdrop(ctx, 'chat:' + id)}<div class="lv-thread lv-scroll">${archiveBar}${items || (arch.hasMore ? '' : c.isBrain ? brainWelcome(v, data.brain.wall?.(), data.brain.get?.().callMe) : lifeGroup ? empty({ title: '群建好了', desc: '说句话，或者先看他们聊。', actionHTML: v.enabled && !v.typing ? btn('watch', '看他们聊', 'lv-paperbtn') : '' }) : empty({ title: '暂无聊天记录', desc: v.floor?.historical ? '截至这一楼，还没有手机消息。' : v.floor ? '手机跟着正文这一楼走，用剧情里的时间。' : batching() ? '按回车先攒着，点发送一起发给 TA。' : '说点什么吧。' }))}${v.enabled ? v.candidates.map(a => agreementCandidateCard(a, { enabled: !locked(), editable: !!v.floor })).join('') : ''}${v.typing ? typingIndicator(name, c.kind === 'group') : ''}${notice}</div>`;
    };
    const noteHTML = v => {
        if (!v.enabled) return `<div class="lv-note lv-chatnote">蓝图 Live 已关闭 · 已保存的纪事仍可读。${go('settings', '打开设置', 'lv-link')}</div>`;
        const f = v.floor;
        let floorBar = '';
        if (f?.historical) floorBar = `<div class="lv-note lv-chatnote lv-floornote" role="status"><span>正在回看${esc(f.label)} · 手机只读，要发消息请回到最新楼</span>${btn('floor-latest', '回到最新楼', 'lv-link')}</div>`;
        else if (f && !f.summaryOk && f.readOnly) floorBar = '<div class="lv-note lv-chatnote lv-floornote" role="status">这楼正文没有写摘要，手机暂时只能看，不能发</div>';
        else if (f?.generating) floorBar = '<div class="lv-note lv-chatnote lv-floornote" role="status">正文生成中 · 现在发的消息先存为草稿，本层写完后自动发出</div>';
        else if (f?.round) {
            const r = f.round, i = r.replyIds.indexOf(r.selectedReplyId);
            const step = (act, text, title, off) => btn(act, text, 'lv-link', title).replace('<button ', off ? '<button disabled ' : '<button ');
            const pager = r.replyIds.length > 1 ? step('floor-prev', '‹', '上一组回复', i <= 0) + `<small>${i + 1} / ${r.replyIds.length}</small>` + step('floor-next', '›', '下一组回复', i < 0 || i + 1 >= r.replyIds.length) : '';
            floorBar = `<div class="lv-chatnote lv-floorround" role="group" aria-label="本楼最后一轮手机回复">${pager}${btn('floor-regen', icon('refresh', 14) + '整轮重生成', 'lv-link')}</div>`;
        }
        return floorBar + (v.draftCount && !locked()
            ? `<div class="lv-delivery lv-chatnote lv-draftbar" role="status"><span>待发送 ${v.draftCount} 条${batching() ? ' · 点发送一起发出' : ''}</span>${btn('commit', '立即发送', 'lv-link')}</div>`
            : '');
    };
    const v0 = ctl.view(), body0 = bodyHTML(v0);
    el.innerHTML = `<div data-region="body" style="display:contents">${body0}</div><div class="lv-composewrap" data-region="compose"><div data-region="note">${noteHTML(v0)}</div><div data-region="quote"></div><div data-region="feed-post"></div><div data-region="select"></div><div class="lv-plus-panel" hidden>${panel}</div><form class="lv-compose" data-form="message"><button type="button" class="lv-btn lv-plus" data-act="plus" aria-expanded="false" aria-label="更多消息" ${v0.canSend ? '' : 'disabled'}>${icon('add', 23)}</button><input name="text" aria-label="消息内容" placeholder="写消息…" maxlength="1000" autocomplete="off" ${v0.canSend ? '' : 'disabled'}><button type="button" class="lv-send" data-act="commit" aria-label="发送消息" ${v0.canCommit ? '' : 'disabled'}>${icon('send', 21)}<i class="lv-sendbadge" data-send-badge ${v0.draftCount ? '' : 'hidden'}>${v0.draftCount || ''}</i></button></form><div data-region="wall">${id === 'brain' ? wallBar(ctx, body0.includes('lv-brain-welcome')) : ''}</div></div>`;
    const bodyEl = el.querySelector('[data-region=body]');
    const noteEl = el.querySelector('[data-region=note]');
    const input = el.querySelector('.lv-compose input');
    const attachment = el.querySelector('[data-region=feed-post]');
    if (post) {
        const summary = post.text || post.images?.[0]?.desc || post.original?.text || '转发微博';
        attachment.innerHTML = `<div class="lv-feed-attachment">${icon('envelope', 19)}<div><b>${post.app === 'weibo' ? '微博' : '朋友圈'} · ${esc(post.author.name)}</b><p>${esc(summary)}</p></div>${btn('clear-post', icon('close', 16), 'lv-iconbtn', '取消带帖')}</div>`;
        ui.onLeave(data.feed.onChange(e => { if (e.op === 'switch') clearPost(); }));
    }
    const quoteEl = el.querySelector('[data-region=quote]');
    const toolsEl = el.querySelector('.lv-plus-panel');
    // 「拍一拍」只在同层出现；别处的戳一戳由忙线条触发。
    if (v0.floor && toolsEl) {
        toolsEl.toggleAttribute?.('data-floor', true);
        toolsEl.innerHTML = panel + btn('pat', icon('hand', 23) + '拍一拍', 'lv-tool');
    }
    if (life && v0.contact?.kind === 'group' && toolsEl) toolsEl.innerHTML = panel + btn('watch', icon('group', 23) + '看他们聊', 'lv-tool');
    if (life && data.mail && v0.contact && v0.contact.kind !== 'group' && toolsEl) toolsEl.innerHTML = panel + mailTools();
    if (life && data.stay && v0.contact && !v0.contact.isBrain && v0.contact.kind !== 'group') {
        toolsEl?.insertAdjacentHTML?.('beforeend', btn('stay', icon('stay', 23) + '一起待着', 'lv-tool'));
    }
    // 提示条停在输入区之上，不压住「整轮重生成」那行。
    const compose = el.querySelector('.lv-composewrap');
    const rootStyle = el.closest?.('#bp-live-root')?.style;
    const liftToast = () => rootStyle?.setProperty('--lv-toast-lift', `${compose.offsetHeight + 28}px`);
    const Observer = el.ownerDocument?.defaultView?.ResizeObserver;
    if (rootStyle && compose && Observer) {
        const observer = new Observer(liftToast);
        observer.observe(compose);
        ui.onLeave(() => { observer.disconnect(); rootStyle.removeProperty('--lv-toast-lift'); });
    }
    const plus = el.querySelector('.lv-plus');
    const toggle = open => {
        const thread = el.querySelector('.lv-thread');
        const nearEnd = thread && thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
        toolsEl.hidden = !open;
        plus.setAttribute?.('aria-expanded', String(open));
        if (nearEnd) scrollDown();
    };
    const dismiss = e => {
        if (!toolsEl.hidden && !e.target.closest?.('.lv-plus,.lv-tool')) toggle(false);
    };
    el.addEventListener?.('click', dismiss, true);
    ui.onLeave(() => el.removeEventListener?.('click', dismiss, true));
    const sendBtn = el.querySelector('.lv-send');
    const sendBadge = el.querySelector('[data-send-badge]');
    const syncSendBtn = v => {
        const disabled = !v.canSend || locked();
        plus.disabled = input.disabled = disabled;
        if (disabled) toggle(false);
        sendBtn.disabled = disabled || (v.draftCount === 0 && !input.value.trim());
        if (sendBadge) {
            sendBadge.textContent = v.draftCount ? String(v.draftCount) : '';
            sendBadge.hidden = !v.draftCount;
        }
    };
    const scrollDown = () => { const t = el.querySelector('.lv-thread'); if (t) t.scrollTop = t.scrollHeight; };
    if (locked()) syncSendBtn(v0);
    select.paint();
    refreshBody = (why = '') => {
        select.sync();
        const v = ctl.view();
        const t = el.querySelector('.lv-thread');
        const prevTop = t ? t.scrollTop : 0;
        const prevHeight = t ? t.scrollHeight : 0;
        const stick = !t || t.scrollHeight - t.scrollTop - t.clientHeight < 80;
        // 收到下一条气泡或刷新已读状态时，点开过的语音与心声保持展开。
        const foldKey = node => node.className + node.closest('[data-msg]').dataset.msg;
        const opened = new Set(Array.from(bodyEl.querySelectorAll?.('.lv-audio[open], .lv-inner-voice[open]') ?? [], foldKey));
        bodyEl.innerHTML = bodyHTML(v);
        if (opened.size) for (const node of bodyEl.querySelectorAll('.lv-audio, .lv-inner-voice')) node.open = opened.has(foldKey(node));
        noteEl.innerHTML = noteHTML(v);
        if (id === 'brain') el.querySelector('[data-region=wall]').innerHTML = wallBar(ctx, !!el.querySelector('.lv-brain-welcome'));
        if (quoteEl) quoteEl.innerHTML = v.quote
            ? '<div class="lv-composequote"><div class="lv-messagequote">' + (v.quoteFrom ? `<b>${esc(v.quoteFrom)}</b>` : '') + `<span>${esc(v.quote)}</span></div>` + btn('clear-quote', icon('close', 16), 'lv-iconbtn', '不引用了') + '</div>' : '';
        syncSendBtn(v);
        select.paint();
        const nextT = el.querySelector('.lv-thread');
        if (why === 'archive-loaded' && nextT) {
            nextT.scrollTop = Math.max(0, prevTop + (nextT.scrollHeight - prevHeight));
        } else if ((why === 'archive-loading' || why === 'archive-error') && nextT) {
            nextT.scrollTop = prevTop;
        } else if (stick || why === 'draft') {
            scrollDown();
        } else if (nextT) {
            nextT.scrollTop = prevTop;
        }
        // 正看着的时候冒出来的，不算未读
        if (!v.typing && ['added', 'typing', 'turn'].includes(why) && !el.ownerDocument?.hidden && ui.isExpanded?.() !== false) ctl.act('read');
        observeRetractions();
        ctx.ui.onRefreshed?.(v);
    };
    const doc = el.ownerDocument;
    const win = doc?.defaultView;
    let visibilityFrame = 0;
    const observed = new Set();

    function observeRetractions() {
        if (visibilityFrame || !win?.requestAnimationFrame) return;
        const bubbles = [...el.querySelectorAll('[data-retracting]')].filter(node => !observed.has(node.dataset.msg));
        if (!bubbles.length) return;
        visibilityFrame = win.requestAnimationFrame(() => {
            visibilityFrame = 0;
            if (!doc.hidden && doc.hasFocus() && ui.canShowSheet?.()) for (const node of bubbles) {
                if (!node.isConnected) continue;
                const bubble = node.querySelector('.lv-bubble');
                const rect = bubble.getBoundingClientRect();
                const thread = node.closest('.lv-thread').getBoundingClientRect();
                const x = (rect.left + rect.right) / 2;
                const top = Math.max(0, rect.top, thread.top);
                const bottom = Math.min(win.innerHeight, rect.bottom, thread.bottom);
                if (bottom > top && bubble.contains(doc.elementFromPoint(x, (top + bottom) / 2))) {
                    if (ctl.act('seeRetraction', node.dataset.msg)) observed.add(node.dataset.msg);
                }
            }
            observeRetractions();
        });
    }

    ui.refreshChat = why => refreshBody(why);
    ui.onLeave(data.on?.('draw:changed', () => refreshBody()) ?? (() => {}));
    ui.onLeave(() => { ui.refreshChat = null; });
    const originalHome = v0.homeChat?.chatId;
    ui.onRefresh(() => {
        if (originalHome !== data.getContact(id)?.homeChat?.chatId) return ui.refresh();
        refreshBody();
    });
    scrollDown();
    observeRetractions();
    ui.onLeave(() => win?.cancelAnimationFrame?.(visibilityFrame));

    const ledger = () => {
        const v = ctl.view();
        const readOnly = locked();
        const chrHTML = v.chronicles.map(c => {
            const allowToggle = v.isParallel && c.status === 'active';
            const toggleBtn = allowToggle && !readOnly
                ? btn(`toggle-story:${c.id}:${c.parallelAllowedInStory ? '0' : '1'}`, c.parallelAllowedInStory ? '已允许带进正文（点此撤回）' : '仅留手机（点此允许进正文）', c.parallelAllowedInStory ? 'lv-paperbtn lv-selected' : 'lv-paperbtn')
                : '';
            const storyTag = { summarized: '已进大总结', recorded: '已记入剧情' }[c.storyState] ?? '';
            const recordBtn = c.storyState === 'recordable' && !readOnly ? btn(`record-story:${c.id}`, '记入剧情', 'lv-paperbtn') : '';
            const opts = toggleBtn || recordBtn ? `<div class="lv-options">${toggleBtn}${recordBtn}</div>` : '';
            return `<section class="lv-chronicle"><small>${esc(c.storyTime || '')} ${c.status === 'active' ? '' : '已停用'}${storyTag ? `<span class="lv-chr-tag">${storyTag}</span>` : ''}</small><p>${esc(c.text)}</p>${opts}</section>`;
        }).join('');
        ui.sheet(`<h2>约定账本</h2>${v.ledger.map(a => `<section class="lv-chronicle"><small>${{ active: '有效', fulfilled: '已兑现', cancelled: '已取消' }[a.state] ?? a.state}</small><p>${esc(a.text)}</p>${a.meta ? `<small>${esc(a.meta)}</small>` : ''}${a.history.map(h => `<small>${esc({ rescheduled: '改期前', cancelled: '取消前', fulfilled: '兑现前' }[h.reason] ?? '')}：${esc(h.text)}</small>`).join('')}${a.state === 'active' && !readOnly ? `<div class="lv-options">${v.floor ? btn(`edit-agreement:${a.id}`, '修改一句', 'lv-paperbtn') : ''}${btn(`fulfill:${a.id}`, '已兑现', 'lv-paperbtn')}${btn(`voidag:${a.id}`, '取消约定', 'lv-paperbtn')}</div>` : ''}</section>`).join('') || empty({ title: '暂无约定', desc: '确认过的约定会留在这里。' })}<h2>手机纪事</h2>${v.isParallel ? '<p class="lv-note">自定义时间时：勾选允许后，该条才会带进「去见面」。</p>' : ''}${v.recordableCount && !readOnly ? `<p class="lv-note">「记入剧情」会在正文末尾写一条只有你们俩知道的旁白；之后喵喵大总结整理到它，就算收录了。关掉 Live 也不会忘。</p><div class="lv-options">${btn('record-story-all', `全部记入剧情（${v.recordableCount} 条）`, 'lv-paperbtn')}</div>` : ''}${chrHTML || '<p class="lv-note">还没有纪事。确认约定、改期或散场后会自动记一条。</p>'}${btn('close', '完成', 'lv-primary')}`, {
            ariaLabel: '约定账本与手机纪事',
            wire: s => wire(s, {
                'edit-agreement': a => editAgreement(a, ledger),
                fulfill: async a => { await run(ctx, ctl.act('fulfill', a)); ledger(); },
                voidag: async a => { await run(ctx, ctl.act('cancelAgreement', a)); ledger(); },
                'record-story': async cid => {
                    const r = await run(ctx, ctl.act('recordToStory', [cid]));
                    if (r?.ok !== false) ui.toast('已记入剧情');
                    ledger();
                },
                'record-story-all': async () => {
                    const r = await run(ctx, ctl.act('recordToStory', null));
                    if (r?.ok !== false) ui.toast('已记入剧情');
                    ledger();
                },
                'toggle-story': async arg => {
                    const pos = arg.lastIndexOf(':');
                    const cid = arg.slice(0, pos);
                    const flag = arg.slice(pos + 1);
                    const r = await run(ctx, ctl.act('toggleChronicleForStory', cid, flag === '1'));
                    if (r?.ok !== false) ui.toast(flag === '1' ? '已允许带进正文' : '已设为仅留手机');
                    ledger();
                },
            }),
        });
    };

    // 约定改一句：候选改措辞，有效约定即改期。
    const editAgreement = (agreementId, done = () => ui.closeSheet()) => {
        const v = ctl.view();
        const target = [...v.candidates, ...v.activeAgreements].find(a => a.id === agreementId);
        if (!target) return ui.toast('这条约定已变化，请刷新后重试');
        ui.sheet(`<form class="lv-richform"><h2>修改约定</h2><label class="lv-field">约定内容<textarea name="text" rows="3" maxlength="200" required>${esc(target.text)}</textarea></label>`
            + (target.meta ? `<p class="lv-note">原先记的「${esc(target.meta)}」不再沿用，需要的话请写进这句里。</p>` : '')
            + `<div class="lv-sheetactions">${btn('back', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">保存</button></div></form>`, {
            ariaLabel: '修改约定',
            wire: sheet => wire(sheet, { back: () => done() }, {
                submit: async e => {
                    const submit = e.target.querySelector('[type=submit]');
                    if (submit.disabled) return;
                    submit.disabled = true;
                    const r = await run(ctx, ctl.act('editAgreement', agreementId, e.target.elements.text.value));
                    submit.disabled = false;
                    if (r.ok && sheet.isConnected) { done(); ui.toast('约定已改好'); }
                },
            }),
        });
    };

    const meetSheet = () => openMeetSheet(ctx, ctl, id);

    const openStickerPicker = () => {
        const fallbackPacks = [{ id: 'pack-art', name: '手绘表情', items: data.listStickers().map(n => ({ stickerId: `pack-art/${n}`, packId: 'pack-art', name: n, category: '手绘', src: '' })) }];
        let activePackId = (data.listStickerPacks?.(id) ?? fallbackPacks)[0]?.id ?? '';
        let activeCat = '全部';
        let keyword = '';

        const renderGridBody = (allItems, cats) => {
            const kw = keyword.trim().toLowerCase();
            const catNow = cats.includes(activeCat) ? activeCat : '全部';
            const filtered = allItems.filter(it =>
                (catNow === '全部' || (it.category || '其他') === catNow)
                && (!kw || `${it.name}${it.category}`.toLowerCase().includes(kw)));
            const capped = !kw && catNow === '全部' && filtered.length > 60;
            const shown = capped ? filtered.slice(0, 60) : filtered;
            return shown.length
                ? `<div class="lv-stickergrid">${shown.map(it => btn(`pick-sticker:${it.stickerId}`, `${sticker(it)}<small>${esc(it.name)}</small>`, 'lv-paperbtn')).join('')}</div>${capped ? `<p class="lv-note">当前共 ${filtered.length} 个表情，先展示前 60 个，可点分类或搜索定位。</p>` : ''}`
                : '<p class="lv-note">这个分类下没有匹配的表情。</p>';
        };

        const paintPicker = () => {
            const curPacks = data.listStickerPacks?.(id) ?? fallbackPacks;
            const curPack = curPacks.find(p => p.id === activePackId) ?? curPacks[0] ?? null;
            if (curPack) activePackId = curPack.id;
            const allItems = curPack?.items ?? [];
            const cats = ['全部', ...new Set(allItems.map(it => it.category || '其他'))];
            if (!cats.includes(activeCat)) activeCat = '全部';

            const packTabs = curPacks.length
                ? `<div class="lv-options">${curPacks.map(p => btn(`st-pack:${p.id}`, `${esc(p.name)}（${p.items.length}）`, `lv-choice ${p.id === activePackId ? 'lv-selected' : ''}`)).join('')}</div>`
                : '<p class="lv-note">当前联系人未启用任何表情包，请点右上角管理启用。</p>';
            const catTabs = cats.length > 2
                ? `<div class="lv-options">${cats.map(c => btn(`st-cat:${c}`, esc(c), `lv-choice ${c === activeCat ? 'lv-selected' : ''}`)).join('')}</div>`
                : '';

            ui.sheet(
                `<div class="lv-sheethead"><h2>表情</h2>${btn('manage-stickers', '管理此人表情包', 'lv-link')}</div>`
                + packTabs
                + catTabs
                + `<label class="lv-search">${icon('search', 15)}<input type="search" data-sticker-search value="${esc(keyword)}" aria-label="搜索表情" placeholder="输入表情名字或分类"></label>`
                + `<div class="lv-stickerscroll" data-sticker-body>${renderGridBody(allItems, cats)}</div>`,
                {
                    ariaLabel: '表情',
                    wire: (s, close) => wire(s, {
                        'st-pack': pid => { activePackId = pid; activeCat = '全部'; paintPicker(); },
                        'st-cat': cat => { activeCat = cat; paintPicker(); },
                        'manage-stickers': () => openContactStickerPacksSheet(ctx, id, {
                            onBack: () => openStickerPicker(),
                            onUpdated: () => refreshBody(),
                        }),
                        'pick-sticker': async sid => {
                            close();
                            if ((await run(ctx, ctl.act('queueSticker', sid)))?.ok !== false) await flow.sendQueued();
                        },
                    }, {
                        input: e => {
                            if (!e.target?.matches?.('[data-sticker-search]')) return;
                            keyword = e.target.value;
                            const bodyBox = s.querySelector('[data-sticker-body]');
                            if (bodyBox && 'tagName' in bodyBox) bodyBox.innerHTML = renderGridBody(allItems, cats);
                            else paintPicker();
                        },
                    }),
                },
            );
        };
        paintPicker();
    };

    const editable = () => !!data.chatEdit?.available(id);
    const showRound = msgId => openRound(ctx, id, msgId, { editable: !locked(), onChange: () => refreshBody() });
    const openMessageMenu = msgId => {
        if (ui.canShowSheet?.() === false) return false;
        const actions = ctl.act('menu', msgId);
        const pick = select.canPick(msgId);
        const round = data.rounds?.of(id, msgId);
        if (!actions.quote && !actions.retract && !actions.record && !pick && !round) return false;
        ui.sheet('<h2>消息操作</h2>' + roundEntry(round) + '<div class="lv-message-actions">'
            + (actions.quote ? btn('quote-message', '引用', 'lv-paperbtn') : '')
            + (actions.retract ? btn('retract-message', '撤回', 'lv-paperbtn') : '')
            + (actions.record ? btn('record-message', '记入剧情', 'lv-paperbtn') : '')
            + (pick ? btn('pick-messages', '多选', 'lv-paperbtn') : '')
            + (pick && editable() ? btn('branch-message', '从这里分支', 'lv-paperbtn') : '')
            + btn('close', '取消', 'lv-link') + '</div>', {
            ariaLabel: '消息操作',
            wire: (sheet, close) => wire(sheet, {
                'open-round': () => showRound(msgId),
                'quote-message': () => { close(); ctl.act('setQuote', msgId); input.focus(); },
                'retract-message': () => { close(); return run(ctx, ctl.act('retract', msgId)); },
                'record-message': () => { close(); return run(ctx, ctl.act('recordMessage', msgId)); },
                'pick-messages': () => { close(); select.enter(msgId); },
                'branch-message': () => { close(); return branchFrom(ctx, id, msgId); },
            }),
        });
        return true;
    };
    ui.onLeave(onLongPress(el, {
        target: event => locked() || select.active() || event.target.closest?.('.lv-inner-voice, [data-act^="person:"]') ? null : event.target.closest?.('[data-msg]')?.dataset.msg,
        ready: msgId => Object.values(ctl.act('menu', msgId)).some(Boolean) || select.canPick(msgId) || !!data.rounds?.of(id, msgId),
        open: openMessageMenu,
    }));

    const flow = createChatFlow({ data, ctl, contactId: id, input: {
        get text() { return input.value; },
        set text(value) { input.value = value; },
        alive: () => input.isConnected,
        focus: () => input.focus(),
    }, ui: {
        changed: () => syncSendBtn(ctl.view()),
        error: error => showError(ctx, error),
        // 第一次发、设定又很长：问一句要不要先整理
        askClean: ({ tokens, sendRaw, stillHere }) => ui.sheet(
            '<h2>先整理一下设定？</h2>'
            + '<p class="lv-note">TA 的设定有点长，这次大约要花 ' + esc(String(tokens)) + ' token。写好的话都还在。可以先把设定整理短一点，也可以就这样发。</p>'
            + '<div class="lv-sheetactions">' + btn('close', '返回', 'lv-link') + btn('send-raw', '直接发送', 'lv-paperbtn') + btn('pick-clean', '先整理', 'lv-primary') + '</div>',
            { ariaLabel: '首次发送提示', wire: (sheet, close) => wire(sheet, {
                'send-raw': async (_value, button) => {
                    if (button.disabled) return;
                    button.disabled = true;
                    try { await sendRaw(close); } catch (error) { button.disabled = false; showError(ctx, error); }
                },
                'pick-clean': () => {
                    close();
                    if (!stillHere()) return;
                    openCardCleanSheet(ctx, id, { firstRun: true, onCancel: () => ui.closeSheet(), onDone: () => {
                        ui.closeSheet();
                        refreshBody();
                        ui.toast('设定整理好了，可以发了');
                    } });
                },
            }) },
        ),
    } });
    const handlers = {
        ...photoActions(ctx),
        round: showRound,
        watch: async (_, button) => { toggle(false); button.disabled = true; await watchGroup(ctx, id); if (button.isConnected) button.disabled = false; },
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
        ...select.handlers,
        'clear-post': clearPost,
        'clear-quote': () => ctl.act('setQuote', ''),
        reedit: msgId => {
            const text = ctl.act('retractionText', msgId);
            if (!text || input.disabled) return;
            if (input.value.trim()) input.value += ' ' + text;
            else input.value = text;
            ctl.act('setDraft', input.value);
            syncSendBtn(ctl.view());
            input.focus();
        },
        'review-retraction': msgId => {
            const text = ctl.act('retractionText', msgId);
            if (text) ui.sheet('<h2>TA 撤回的消息</h2><p class="lv-retraction-text">' + esc(text) + '</p>'
                + btn('close', '完成', 'lv-primary'), { ariaLabel: 'TA 撤回的消息' });
        },
        commit: () => flow.send(input.value),
        rmdraft: draftId => run(ctx, ctl.act('removeDraft', draftId)),
        poke: async () => {
            const r = await run(ctx, ctl.act('poke'));
            if (r?.ok !== false) ui.toast('已戳了戳对方');
        },
        plus: () => toggle(toolsEl.hidden),
        stickers: () => { toggle(false); openStickerPicker(); },
        rich: kind => {
            toggle(false);
            openRichForm({ ...ctx, data: flow.richData() }, id, kind, false, batching());
        },
        'mail-write': () => ui.navigate('mail/write/' + id),
        'mail-trip': () => { toggle(false); return openDepart(ctx, id, refreshBody); },
        jump: msgId => {
            const target = Array.from(bodyEl.querySelectorAll('[data-msg]')).find(node => node.dataset.msg === msgId);
            if (!target) return ui.toast('那条在更早的记录里');
            target.scrollIntoView({ block: 'center', behavior: 'smooth' });
            target.classList.remove('lv-found');
            void target.offsetWidth;
            target.classList.add('lv-found');
        },
        'open-mail': letterId => ui.navigate('mail/' + letterId),
        'open-diary': () => ui.navigate('diary/' + id),
        pat: async () => {
            toggle(false);
            const c = ctl.view().contact;
            const send = async target => { if ((await run(ctx, ctl.act('queueSticker', { kind: 'poke', ...(target && { target }) })))?.ok !== false) await flow.sendQueued(); };
            if (c.kind !== 'group') return send('');
            const names = c.participantIds.map(member => data.getContact(member)?.name).filter(Boolean);
            ui.sheet('<h2>拍一拍谁？</h2><div class="lv-options">' + names.map((name, i) => btn('pat-member:' + i, esc(name), 'lv-paperbtn')).join('') + '</div>' + btn('close', '取消', 'lv-link'), {
                ariaLabel: '选择群成员',
                wire: (sheet, close) => wire(sheet, { 'pat-member': i => { close(); return send(names[Number(i)]); } }),
            });
        },
        'open-payment': msgId => {
            const v = ctl.view();
            const target = v.items.find(it => it.msg?.id === msgId)?.msg;
            if (!target || target.from === 'me' || !['redpacket', 'transfer'].includes(target.kind)) return;
            const pending = target.status == null || target.status === 'pending';
            const canSettle = v.enabled && !target.archived && (!v.floor || (!v.floor.generating && !v.floor.readOnly && !v.floor.historical)) && !locked();
            const result = pending ? '待处理' : target.status === 'returned' ? '已退回' : '已收下';
            const title = target.kind === 'redpacket' ? '红包' : '转账';
            const actions = pending && canSettle ? btn('payment:accept', '收下', 'lv-primary') + btn('payment:return', '退回', 'lv-paperbtn') : '';
            ui.sheet(`<div class="lv-payslip">${icon(target.kind, 30)}<h2>${title}</h2><strong>${target.amount ? `¥ ${esc(target.amount)}` : '没写金额'}</strong>${target.note ? `<p>${esc(target.note)}</p>` : ''}${pending ? '' : `<small>${result}</small>`}</div><div class="lv-sheetactions">${actions}${btn('close', '关闭', 'lv-paperbtn')}</div>`, {
                ariaLabel: title + '详情', wire: (sheet, close) => wire(sheet, {
                    payment: async (action, button) => {
                        button.disabled = true;
                        const done = await run(ctx, ctl.act('settle', msgId, action));
                        if (done?.ok) close(); else button.disabled = false;
                    },
                }),
            });
        },
        visit: msgId => {
            const target = ctl.view().items.find(it => it.msg?.id === msgId)?.msg;
            const url = safeHttpUrl(target?.url);
            if (!url) return;
            ui.sheet(`<h2>打开外部链接？</h2><p class="lv-caption">${esc(url)}</p><div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<a class="lv-btn lv-primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">确认打开</a></div>`, { ariaLabel: '打开外部链接' });
        },
        'load-more': () => ctl.act('loadMore'),
        retry: msgId => run(ctx, ctl.act('retry', msgId)),
        'retry-vision': async (msgId, button) => {
            button.disabled = true;
            try {
                const ok = await data.retryVision(id, msgId);
                ui.toast(ok ? '已转述，后续回信可以读到' : '识图失败，图片描述仍保留');
            } catch (e) { showError(ctx, e); }
            finally { button.disabled = false; }
        },
        accept: async a => { const r = await run(ctx, ctl.act('accept', a)); if (r.ok) ui.toast('已记进约定账本'); },
        'edit-agreement': a => editAgreement(a),
        ignore: a => run(ctx, ctl.act('ignore', a)),
        ledger,
        'open-share': msgId => {
            const target = ctl.view().items.find(it => it.type === 'msg' && it.msg.id === msgId)?.msg;
            if (target) openShareReaderSheet(ctx, target);
        },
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
        person: member => (life ? openContactProfileSheet(ctx, member, { onUpdated: () => refreshBody() }) : openPersonHome(ctx, member)),
        experience: key => {
            const found = experiences[Number(key)];
            if (!found) return;
            const top = el.querySelector('.lv-thread')?.scrollTop ?? 0;
            openExperience(ctx, found, { back: () => {
                ui.closeSheet();
                const thread = el.querySelector('.lv-thread');
                if (thread) thread.scrollTop = top;
            } });
        },
        'floor-latest': () => ctl.act('floorLatest'),
        'floor-prev': async () => { const r = ctl.view().floor?.round; if (r) await run(ctx, ctl.act('floorRound', 'select', r.replyIds[r.replyIds.indexOf(r.selectedReplyId) - 1])); },
        'floor-next': async () => { const r = ctl.view().floor?.round; if (r) await run(ctx, ctl.act('floorRound', 'select', r.replyIds[r.replyIds.indexOf(r.selectedReplyId) + 1])); },
        'floor-regen': async () => { await run(ctx, ctl.act('floorRound', 'regen')); },
        'choose-save': () => chooseSave(ctx, id, refreshBody),
        'dismiss-save': async chatId => {
            try { await data.dismissSaveImport(id, chatId); refreshBody(); }
            catch (err) { showError(ctx, err); }
        },
        profile: () => openContactProfileSheet(ctx, id, { onUpdated: () => refreshBody() }),
        call: () => ui.navigate(`chat/${id}/call`),
        stay: () => (toggle(false), inStay(data, id) ? ui.navigate(`chat/${id}/stay`) : openStayForm(ctx, id)),
        'stay-back': () => ui.navigate(`chat/${id}/stay`),
        'stay-record': msgId => {
            const msg = ctl.view().items.find(it => it.msg?.id === msgId)?.msg;
            if (msg) openStayRecord(ctx, msg, ctl.view().enabled && !locked() ? () => openStayForm(ctx, id) : null);
        },
        'call-record': msgId => {
            const msg = ctl.view().items.find(it => it.msg?.id === msgId)?.msg;
            if (msg) openCallRecord(ctx, id, msg, ctl.view().enabled && !locked());
        },
        'chat-more': () => {
            const v = ctl.view();
            const group = v.contact?.kind === 'group';
            ui.sheet(`<h2>${group ? '群聊' : '私聊'}操作</h2>` + (noticeHTML ? `<div class="lv-chatnotes">${noticeHTML}</div>` : '')
                + (v.enabled && data.peek && !v.contact?.isBrain && !group ? peekEntry : '') + '<div class="lv-morelist">' + (group ? btn('watch', '看他们聊', 'lv-paperbtn') : '') + (v.contact?.isBrain && data.morning ? go('morning/brain', '今天的一页', 'lv-paperbtn') : '') + select.moreHTML()
                + (editable() ? btn('branches', `聊天分支${data.chatEdit.list(id).list.length ? ` · ${data.chatEdit.list(id).list.length} 条` : ''}`, 'lv-paperbtn') + btn('clear-chat', '清空聊天，重新开始', 'lv-paperbtn') : '') + btn('text-size', '字号', 'lv-paperbtn') + '</div>' + btn('close', '关闭', 'lv-link'), {
                ariaLabel: group ? '更多群聊操作' : '更多私聊操作',
                wire: s => wire(s, {
                    watch: () => { ui.closeSheet(); return watchGroup(ctx, id); },
                    ...select.moreHandlers,
                    peek: () => openPeek(ctx, id),
                    branches: () => openBranches(ctx, id),
                    'clear-chat': () => openClearChat(ctx, id),
                    'text-size': () => openTextSize(ctx),
                    ...Object.fromEntries(['ask-search-consent', 'open-deck-tip', 'open-clean-tip', 'dismiss-token-tip'].map(op => [op, (...a) => { ui.closeSheet(false); return handlers[op](...a); }])),
                }),
            });
        },
        'open-deck-tip': () => openProfileDeckSheet(ctx, id, { onUpdated: () => refreshBody() }),
        'open-clean-tip': () => openCardCleanSheet(ctx, id, { onDone: () => { refreshBody(); openProfileDeckSheet(ctx, id, { onUpdated: () => refreshBody() }); } }),
        'dismiss-token-tip': () => ctl.act('dismissTokenTip'),
        offlinemeet: () => openOfflineMeetSheet(ctx, ctl.view().contact),
        'resume-meet': () => meeting.lifeId === data.context.get().lifeId ? ui.navigate('chat/' + meeting.contactId + '/pages') : ui.toast('请回到上次见面的人生'),
        reread: ref => {
            lastRead.set(data, { lifeId: data.context.get().lifeId, contact: id, card: cards.get(ref) });
            ui.navigate('chat/' + id + '/pages/' + ref);
        },
        openmeet: async () => { if (life) return ui.navigate('chat/' + id + '/pages'); const r = await run(ctx, ctl.act('openMeet')); if (r.ok) meetSheet(); },
        recap: () => {
            const v = ctl.view();
            ui.sheet(`<h2>本次见面</h2><p>带进正文的近况（沿用正文时间）</p><ul>${v.meeting.lines.map(t => `<li>${esc(t)}</li>`).join('')}</ul>${btn('close', '回到对话', 'lv-primary')}`, { ariaLabel: '本次见面' });
        },
        part: async () => { const r = await run(ctx, ctl.act('part')); if (r.ok) ui.toast('已散场 · 手机纪事已更新'); },
    };
    const readActions = new Set(['jump', 'open-mail', 'open-diary', 'round', 'resume-meet', 'reread', 'person', 'experience', 'floor-latest', 'visit', 'review-retraction', 'recap', 'load-more', 'ledger', 'open-share', 'stay-record']);
    wire(el, Object.fromEntries(Object.entries(handlers).map(([key, run]) =>
        [key, (...args) => { if (readActions.has(key) || !locked()) return run(...args); }])), {
        input: e => { if (e.target === input) { ctl.act('setDraft', input.value); syncSendBtn(ctl.view()); } },
        submit: async e => {
            if (e.target.dataset.form === 'callme') {
                const name = e.target.elements.callMe.value.trim();
                if (!name) return ui.toast('先写个称呼');
                try { await saveCallMe(data, name); refreshBody(); ui.toast('记住了，' + name); }
                catch (error) { showError(ctx, error); }
                return;
            }
            if (locked()) return;
            const text = input.value;
            if (!text.trim()) return;
            if (!batching()) { await flow.send(text); return; }
            input.value = '';
            const r = await ctl.act('queue', text);
            if (!r.ok) { input.value = text; showError(ctx, r.error); }
            syncSendBtn(ctl.view());
            input.focus();
        },
    });
    if (route.id === 'meet') ui.afterRender = meetSheet;
}
