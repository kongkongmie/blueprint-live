import { openShare } from './share-card/index.js';
import { backdrop, keepBackdrop } from './backgrounds.js';
import { audience, authorKey, buildFeedView, feedLabel, feedNotice, isSelf, isVerified, postTitle, realTipDue } from '../../../src/apps/feed-view.js';
import { chatImageSrc, shownName } from '../../../src/apps/kit.js';
import { drawnPhoto } from '../drawn-photo.js';
import { photoActions } from './draw.js';
import { cameraButton, wireCamera } from './image-panel.js';
import { btn, empty, esc, heading, icon, portrait } from '../parts.js';
import { coverPrint } from '../materials.js';
import { shore } from '../prints.js';
import { accountsHTML, editMyAlt, followButton, guessAlt, profileHTML, tellMyAlt } from './feed-alts.js';
import { editAppName } from './feed-names.js';
import { openArticle } from './link-reader/index.js';
import { offNote, showError, wire, withBusy } from './shared.js';

const pad = n => String(n).padStart(2, '0');
function stamp(at) {
    const d = new Date(at);
    return `${d.getMonth() + 1}月${d.getDate()}日　${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function face(data, a) {
    if (a.kind === 'alt') return portrait(a.seed);
    const src = a.kind === 'me' ? data.getUserProfile()?.avatar : a.contactId && data.getContactAvatar(a.contactId);
    return portrait(a.kind === 'me' ? 'me' : ((a.contactId && data.getContact?.(a.contactId)) || a.name), '', src || '');
}
// 同层动态按剧情时间记。
const when = item => (item.storyTime ? esc(item.storyTime) : stamp(item.at));
function content(p, draw) {
    const raw = [p.text, p.topic].filter(Boolean).join(' ');
    const text = esc(raw).replace(/#[^#\n]+#/g, '<strong>$&</strong>');
    const photos = (p.images || []).map(pic => {
        const src = chatImageSrc(pic.src);
        return src ? `<img loading="lazy" src="${esc(src)}" alt="${esc(pic.desc)}">`
            : drawnPhoto(draw, { desc: pic.desc, contactId: p.author.kind === 'me' ? 'me' : p.author.kind === 'alt' ? '' : p.author.contactId, place: 'feed' });
    }).join('');
    return `${text ? `<p>${text}</p>` : ''}${photos ? `<div class="lv-feed-photos">${photos}</div>` : ''}`;
}
// 真热点的来源卡片；正文就是标题时（手机自己补的那种）卡片里不再抄一遍。
function source(p, id) {
    if (!p.real) return '';
    const title = p.text === p.real.title ? '看原文' : p.real.title;
    return btn('source:' + id, `<b>${esc(title)}</b><small>${icon('link', 13)}${esc(p.real.sourceLabel)}</small>`, 'lv-rich lv-web lv-linkcard lv-feed-source', '打开链接');
}
function original(p, draw, id) {
    return `<section class="lv-feed-original"><b>@${esc(p.author.name)}</b>${content(p, draw)}${id ? source(p, id) : ''}</section>`;
}
function interactions(p, weibo, readOnly) {
    const likes = !weibo && p.likes.length ? `<div>${icon('heart', 14)} ${esc(p.likes.join('、'))}</div>` : '';
    const comments = p.comments.map(c => {
        const line = `<b>${esc(c.author.name)}</b>${c.replyName ? ` 回复 <b>${esc(c.replyName)}</b>` : ''}：${esc(c.text)}`;
        return readOnly ? `<div class="lv-feed-comment">${line}</div>` : c.author.kind === 'npc' && c.author.netId
            ? `<div class="lv-feed-comment">${btn(`npc:${p.id}:${c.id}`, esc(c.author.name), 'lv-link')}${btn(`reply:${p.id}:${c.id}`, esc(c.text), 'lv-link')}</div>`
            : btn(`reply:${p.id}:${c.id}`, line, 'lv-feed-comment');
    }).join('');
    return likes || comments ? `<div class="lv-feed-notes">${likes}${comments}</div>` : '';
}
function entry(p, album, avatarHTML, contacts, readOnly, draw, following) {
    const a = p.author, wb = p.app === 'weibo';
    const avatar = !wb && a.kind === 'contact' && contacts.has(a.contactId) && a.contactId !== 'brain'
        ? btn('go:chat/' + a.contactId + '/profile', avatarHTML, 'lv-feed-avatar', a.name + '的资料')
        : btn((!readOnly && a.kind === 'npc' && a.netId ? 'npc:' : 'album:') + p.id, avatarHTML, 'lv-feed-avatar', `查看${a.name}的${wb ? '主页' : '相册'}`);
    const send = a.contactId && contacts.has(a.contactId) && (a.kind !== 'alt' || a.discovered === 'open') ? btn('dm:' + p.id, icon('envelope', 17), '', '带帖私聊') : '';
    const like = btn('like:' + p.id, icon('heart', 16) + (wb ? p.likeCount : p.mine.liked ? '取消赞' : '赞'), p.mine.liked ? 'lv-feed-liked' : '', p.mine.liked ? '取消赞' : '赞');
    const comment = btn('comment:' + p.id, icon('chat', 16) + (wb ? p.comments.length : '评论'), '', '评论');
    const count = (name, label, n) => `<span aria-label="${label} ${n}">${icon(name, 16)}${n}</span>`;
    const date = `<time>${when(p)}${Array.isArray(p.visibleTo) ? ' · 部分可见' : ''}</time>`;
    // 历史楼只读：会写入的按钮不出，微博留数字。
    const more = btn('more',icon('more',18),'lv-feed-more','更多动态操作');
    const ops = readOnly ? (wb ? count('repost', '转发', p.reposts) + count('chat', '评论', p.comments.length) + count('heart', '赞', p.likeCount) : date)
        : wb ? btn('repost:' + p.id, icon('repost', 16) + p.reposts, '', '转发') + comment + like + send + more
        : date + send + more;
    const handle = wb ? `${p.verified ? '<i class="lv-feed-verified" title="认证">V</i>' : ''} <time>${esc(p.handle)}　${when(p)}</time>` : '';
    // 好友默认都关注着，卡片上只在没关注时出按钮；取消去主页。
    const follow = wb && !album && !readOnly && !isSelf(a) && !(following && a.kind === 'contact') ? followButton('follow:' + p.id, following, a.name) : '';
    return `<article class="lv-feed-post" data-post="${esc(p.id)}">${album && !wb ? `<time>${when(p).split('　')[0]}</time>` : avatar}
        <div><header><b>${esc(a.name)}</b>${handle}${follow}</header>${content(p, draw)}${source(p, p.id)}${p.original ? original(p.original, draw, p.id) : ''}
        <footer>${ops}</footer>${readOnly ? '' : `<div class="lv-feed-menu" hidden>${wb ? '' : like + comment}${btn('pz-feed:' + p.id,'分享','lv-paperbtn lv-sc-open')}</div>`}${interactions(p, wb, readOnly)}</div></article>`;
}

function editor(ctx, app, done, post, reply, repost) {
    const { data, ui } = ctx;
    const contacts = data.getContacts().filter(c => c.kind !== 'group');
    const title = repost ? '转发这条' : reply ? `回复 ${reply.author.name}` : post ? '评论' : postTitle(data, app);
    const fields = app === 'weibo' ? '<label class="lv-field">话题<input name="topic" maxlength="60" placeholder="添加一个话题"></label>'
        : `<fieldset><legend>谁可以看</legend><label><input type="radio" name="scope" value="all" checked>全部</label>
        <label><input type="radio" name="scope" value="pick" ${contacts.length ? '' : 'disabled'}>选联系人</label>
        <div class="lv-feed-choices" hidden>${contacts.map(c => `<label><input type="checkbox" name="person" value="${esc(c.id)}">${esc(shownName(c))}</label>`).join('')}</div></fieldset>`;
    const extras = `<label class="lv-field">相片描述（选填）<input name="desc" placeholder="不上传图片也可以写下画面"></label>
        <label class="lv-feed-file">${icon('image', 17)}<span>选择本地图片（选填）</span><input name="photo" type="file" accept="image/png,image/jpeg,image/webp,image/gif"></label>${cameraButton()}${fields}`;
    const mine = app === 'weibo' && data.feed.alts.mine();
    const account = mine ? `<fieldset><legend>用哪个号</legend><label><input type="radio" name="account" value="" checked>大号</label>
        <label><input type="radio" name="account" value="alt">小号 @${esc(mine.handle)}</label></fieldset>` : '';
    const context = reply ? `<div class="lv-feed-original">${esc(reply.text)}</div>` : post ? original(post) : '';
    ui.sheet(`<form class="lv-feed-editor"><h2>${esc(title)}</h2>${context}
        <label class="lv-field"><textarea name="text" rows="${post ? 3 : 4}" aria-label="内容" placeholder="${repost ? '说说转发的理由（选填）' : post ? '写下这一句…' : '这一刻，想分享什么？'}"></textarea></label>
        ${post ? '' : extras}${account}<div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button class="lv-primary" type="submit">${post && !repost ? '发送' : '发布'}</button></div></form>`, {
        ariaLabel: title,
        wire: (sheet, close) => wireCamera(sheet, sheet.querySelector('[name=photo]')) ?? wire(sheet, {}, {
            change: ({ target }) => {
                if (target.name === 'scope') sheet.querySelector('.lv-feed-choices').hidden = target.value !== 'pick';
                if (target.name === 'photo') sheet.querySelector('.lv-feed-file span').textContent = target.files[0]?.name || '选择本地图片（选填）';
            },
            submit: async e => {
                const form = e.target, button = form.querySelector('[type=submit]');
                if (button.disabled || !data.isEnabled()) return;
                const f = new FormData(form), text = f.get('text').trim(), asAlt = f.get('account') === 'alt';
                button.disabled = true;
                try {
                    if (repost) await data.feed.repost(post.id, text, { asAlt });
                    else if (reply) await data.feed.reply(post.id, reply.id, text, { asAlt });
                    else if (post) await data.feed.comment(post.id, text, { asAlt });
                    else {
                        const file = form.elements.photo.files[0], desc = f.get('desc').trim();
                        const visibleTo = app === 'weibo' ? 'all' : audience(f.get('scope'), f.getAll('person'), data.getContacts().filter(c => c.kind !== 'group'));
                        const saved = await data.feed.post({ app, text, visibleTo, images: file || desc ? [{ file, desc }] : [], topic: f.get('topic'), asAlt });
                        if (file && !saved.images?.[0]?.src) ui.toast('图片未上传，已发布相片描述');
                    }
                    if (sheet.isConnected) { close(); done(!post || repost); }
                } catch (error) { button.disabled = false; if (sheet.isConnected) showError(ctx, error); }
            },
        }),
    });
}

export function feedScreen(el, ctx, route) {
    const { data, ui } = ctx, { feed } = data, app = route.id;
    const wb = app === 'weibo', home = 'chat/' + (String(route.path).split('/')[1] === 'farmer' ? 'farmer' : 'brain');
    let hot = wb || route.path === 'weibo/hot', topic, busy = false, active = true, tip = false;
    // moments/of/<id>：从资料页进来的 TA 的朋友圈，返回键回资料页。
    const [, of, person] = String(route.path ?? '').split('/');
    const only = of === 'of' && data.getContact?.(person);
    let album = only ? { kind: 'contact', contactId: only.id, name: only.name } : undefined;
    let rows, trends, savedScroll = 0;
    const myName = () => { const me = data.getUserProfile(); return me?.netName || me?.name || '我'; };
    const contactName = id => { const c = id && data.getContact?.(id); return c ? shownName(c) : ''; };
    const myAlt = () => { const alt = feed.alts.mine(); return alt && { kind: 'alt', mine: true, altId: alt.altId, name: alt.handle, seed: alt.seed, bio: alt.bio, history: alt.history }; };
    const enabled = () => data.isEnabled() && !!feed.snapshot();
    const historical = () => !!data.floor?.status?.().historical;
    const draw = (top = false) => {
        if (!active) return;
        const label = feedLabel(data, app);
        const scroller = el.querySelector('.lv-scroll');
        const scroll = top ? 0 : scroller?.scrollTop || 0;
        const viewportTop = scroll && scroller.getBoundingClientRect().top;
        const anchor = scroll && [...scroller.querySelectorAll('[data-post]')].find(n => n.getBoundingClientRect().bottom > viewportTop);
        const offset = anchor && anchor.getBoundingClientRect().top;
        ({ rows, trends } = buildFeedView(feed.list(app), { app, hot: hot && !album, author: album && authorKey(album), topic, isFollowed: feed.follows.has, contacts: data.getContacts() }));
        // 改名、认出来之后，主页跟着换成最新的样子。
        if (album) album = rows[0]?.author ?? (album.mine ? { ...album, ...myAlt() } : album);
        const who = wb ? null : album || { kind: 'me', name: myName() };
        const avatars = new Map(), contacts = new Set(data.getContacts().map(c => c.id));
        const entries = rows.map(p => {
            const key = authorKey(p.author);
            if (!avatars.has(key)) avatars.set(key, face(data, p.author));
            return entry(p, album, avatars.get(key), contacts, historical(), data.draw, wb && feed.follows.has(p.author));
        });
        const scene = coverPrint(album?.name);
        const mine = who?.kind === 'me';
        const cover = wb ? '' : `<div class="lv-feed-cover${mine ? ' lv-cover-mine' : ''}">${mine ? '<div class="lv-print lv-cover-glass" aria-hidden="true"></div>' : `<div class="lv-print" data-print="${scene}">${shore(scene)}</div>`}${mine ? backdrop(ctx, 'cover') : ''}<div><b>${esc(who.name)}</b></div>${face(data, who)}</div>`;
        const profile = wb && album ? profileHTML({ ...album, realName: contactName(album.contactId) }, { face: face(data, album), count: rows.length, verified: isVerified(album),
            live: enabled() && !historical(), following: feed.follows.has(album), signature: album.kind === 'contact' ? data.getContact?.(album.contactId)?.signature : '' }) : '';
        const accounts = wb && enabled() && !historical() ? accountsHTML(myName(), feed.alts.mine(), label) : '';
        const search = hot ? `<section class="lv-feed-trends"><h3>${icon('search', 16)} 热搜</h3>${trends.map((tag, i) => btn('trend:' + i, `<i>${i + 1}</i>${esc(tag)}`, topic === tag ? 'lv-selected' : '')).join('') || '<small>有话题后会在这里上榜</small>'}</section>` : '';
        const tabs = wb && !album ? `<nav class="lv-feed-tabs" role="tablist" aria-label="${esc(label)}">${[['hot', '热门', hot], ['following', '关注', !hot]].map(([id, name, on]) => `<button type="button" class="lv-btn${on ? ' lv-selected' : ''}" role="tab" aria-selected="${on}" data-act="tab:${id}">${name}</button>`).join('')}</nav>` : '';
        const netTip = tip ? `<p class="lv-note lv-feed-nettip">想看真热点，${btn('net-settings', '去设置里打开联网', 'lv-link')}</p>` : '';
        const right = enabled() && !historical() ? btn('refresh-feed', icon('refresh', 20), busy ? 'lv-iconbtn lv-spinning' : 'lv-iconbtn', busy ? '刷新中…' : '刷新') + btn('publish', icon(wb ? 'pen' : 'camera', 21), 'lv-iconbtn', postTitle(data, app)) + (album || !feed.names ? '' : btn('app-name', icon('more', 20), 'lv-iconbtn', `给${label}改名`)) : '';
        const head = heading({ back: only ? ui.contactBack?.(`chat/${only.id}/profile`) ?? `chat/${only.id}/profile` : data.context?.get()?.lifeId === 'brain' ? home : undefined, backAction: album && !only && 'exit-album', title: album ? (wb ? `${label}主页` : '个人相册') : label, right });
        const blank = empty({ title: wb && !hot && !album ? '关注的人还没发帖' : '这一页还是空的', desc: !enabled() ? '开启 Live 并打开正文聊天后即可刷新。' : wb && !hot && !album ? '在「热门」里看到喜欢的，点一下关注。' : '和朋友聊聊天，或刷新看看新动态。' });
        keepBackdrop(el, () => { el.innerHTML = head + tabs
            + `<div class="lv-scroll lv-feed ${wb ? 'lv-feed-weibo' : ''} ${album && !wb ? 'lv-feed-album' : ''}">${offNote(ctx)}${feed.snapshot() ? '' : '<p class="lv-note">请先打开正文聊天</p>'}${historical() ? '<p class="lv-note">正在回看历史楼，这里只能看。</p>' : ''}${wb ? netTip + (profile || accounts + search) : cover}
            ${entries.join('') || blank}</div>`; });
        const next = el.querySelector('.lv-scroll');
        const same = anchor && [...next.querySelectorAll('[data-post]')].find(n => n.dataset.post === anchor.dataset.post);
        next.scrollTop = same ? same.getBoundingClientRect().top - offset : scroll;
        if (busy && enabled()) el.querySelector('[data-act=refresh-feed]').disabled = true;
    };
    function markRead() {
        if (!album && !topic && enabled() && ui.canShowSheet() && feed.unread(app)) feed.markRead(app).catch(e => showError(ctx, e));
    }
    function done(published) {
        if (published && !only) topic = album = null;
        draw(published);
        markRead();
    }
    const find = id => rows.find(p => p.id === id);
    const edit = (id, reply, repost) => editor(ctx, app, done, find(id), reply, repost);
    const write = fn => async (arg, extra) => {
        if (!enabled()) return ui.toast('请先开启 Live 并打开聊天');
        try { await fn(arg, extra); } catch (e) { if (active) showError(ctx, e); }
    };
    const openNpc = who => {
        if (!who?.netId || who.kind !== 'npc') return openHome(who);
        const existing = data.getContacts().find(c => c.netId === who.netId && [c.name,...(c.aliases ?? [])].includes(who.name));
        if (existing) return ui.navigate('chat/' + existing.id + '/profile');
        const cand = data.getPendingFriends?.().find(c => c.netId === who.netId && [c.name,...(c.aliases ?? [])].includes(who.name));
        if (!cand || historical()) return openHome(who);
        ui.sheet('<h2>' + esc(who.name) + '</h2><p class="lv-note">' + esc(cand.brief || '这位在关系网资料中。') + '</p>'
            + '<div class="lv-sheetactions">' + btn('album', '看相册', 'lv-paperbtn') + btn('add', '加为联系人', 'lv-primary') + '</div>', {
            ariaLabel: who.name, wire: (sheet, close) => wire(sheet, { album: () => { close(); openHome(who); }, add: write(async () => {
                const c = await data.addContactFromPending(cand.id); close(); ui.toast('已添加联系人'); draw();
            }) }),
        });
    };
    const openHome = who => { savedScroll = el.querySelector('.lv-scroll').scrollTop; album = who; draw(true); };
    const confront = write(async (id, postId) => {
        await feed.alts.confront(id);
        ui.navigate(`chat/${id}/feed/${postId}`);
    });
    draw(true);
    wire(el, {
        ...photoActions(ctx),
        source: id => { const p = find(id); openArticle(ctx, p.real ?? p.original?.real); },
        'net-settings': () => ui.navigate('settings/feed'),
        'home-main': () => openHome({ kind: 'me', name: myName() }),
        'home-alt': () => openHome(myAlt()),
        'my-alt': write(() => editMyAlt(ctx, () => { if (active) draw(); })),
        'alt-tell': write(() => tellMyAlt(ctx)),
        'alt-guess': write(() => guessAlt(ctx, rows[0].id, { confront })),
        'alt-confront': () => confront(album.contactId, rows[0].id),
        'alt-chat': () => ui.navigate(`chat/${album.contactId}`),
        album: id => openHome(find(id).author),
        npc: key => { const [id,cid] = key.split(':'); const p = find(id); if (p) openNpc(cid ? p.comments.find(c => c.id === cid)?.author : p.author); },
        'exit-album': () => { album = null; draw(true); el.querySelector('.lv-scroll').scrollTop = savedScroll; markRead(); },
        tab: id => { hot = id === 'hot'; topic = null; draw(true); },
        follow: write(id => { const { author } = find(id); return feed.follows.set(author, !feed.follows.has(author)); }),
        'follow-home': write(() => feed.follows.set(album, !feed.follows.has(album))),
        trend: i => { topic = topic === trends[i] ? null : trends[i]; draw(true); },
        'pz-feed': id => openShare(el,ctx,app,id),
        more: (_, b) => { const menu = b.closest('footer').nextElementSibling; menu.hidden = !menu.hidden; },
        publish: write(() => editor(ctx, app, done)),
        'app-name': write(() => editAppName(ctx, app)),
        like: write(id => feed.like(id)),
        comment: write(id => edit(id)),
        reply: write(key => { const [id, cid] = key.split(':'); edit(id, find(id).comments.find(c => c.id === cid)); }),
        repost: write(id => edit(id, null, true)),
        dm: write(id => ui.navigate(`chat/${find(id).author.contactId}/feed/${id}`)),
        'refresh-feed': write(async () => {
            if (busy) return;
            busy = true; draw();
            try {
                const result = await withBusy(ctx, `正在刷新${feedLabel(data, app)}动态…`, () => feed.refresh());
                if (active && !feedNotice({ op: 'manual', result }, data.getContacts())) ui.toast('暂时没有新动态');
                // 出现过一次就记下，离开这页后不再提。
                if (active && realTipDue(data, app)) { tip = true; await data.updateSettings({ share: { feedTipSeen: true } }); }
            } finally { busy = false; draw(); if (active) markRead(); }
        }),
    });
    ui.onLeave(() => { active = false; });
    ui.onLeave(data.on?.('draw:changed', () => draw()) ?? (() => {}));
    ui.onLeave(feed.onChange(event => {
        if (event.op === 'switch') { ui.navigate(data.context?.get()?.lifeId === 'brain' ? app + '/brain' : app); return; }
        if (event.op === 'read' || event.op === 'manual' && busy) return;
        draw();
        markRead();
    }));
    ui.onRefresh(event => { if (event === 'enabled:changed') ui.refresh(); });
    markRead();
}
