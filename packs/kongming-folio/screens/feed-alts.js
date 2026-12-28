// 微博主页与小号：谁的主页都长一样，认出来之前不给任何多余的提示。
import { shownName } from '../../../src/apps/kit.js';
import { btn, esc, icon } from '../parts.js';
import { showError, wire } from './shared.js';

// 路人没有存简介，按名字固定给一句，免得有没有简介就能看出谁是小号。
const BIOS = ['随便发发', '在线时间不定', '别问，问就是在上班', '记性不好，记在这里', '本人已读', '晚睡协会会员', '这里没什么好看的',
    '不接广告', '吃饭最大', '说话不算数', '养猫的', '下雨就不出门', '偶尔诈尸', '话多，见谅', '路过人间', '今天也没早起'];
const bioOf = name => BIOS[[...String(name)].reduce((n, ch) => (n * 31 + ch.codePointAt(0)) >>> 0, 7) % BIOS.length];

/** 「关注」按钮。小号和路人一个样，看不出区别。 */
export const followButton = (act, on, name) => `<button type="button" class="lv-btn lv-feed-follow${on ? ' lv-on' : ''}" data-act="${esc(act)}" aria-pressed="${on}" aria-label="${on ? '取消关注' : '关注'}${esc(name)}">${on ? '已关注' : '关注'}</button>`;

export function profileHTML(author, { face, count, signature, live, verified, following }) {
    const alt = author.kind === 'alt';
    const bio = alt ? author.bio || bioOf(author.seed) : signature || (author.kind === 'npc' ? bioOf(author.name) : '');
    const known = alt && author.discovered;
    const follow = live && !author.mine && author.kind !== 'me' ? followButton('follow-home', following, author.name) : '';
    const actions = follow + (!live ? '' : author.mine ? btn('my-alt', `${icon('pen', 16)}改昵称和简介`, 'lv-paperbtn') + btn('alt-tell', '告诉谁', 'lv-paperbtn')
        : author.kind === 'me' || author.kind === 'contact' ? ''
        : author.discovered === 'quiet' ? btn('alt-confront', '去摊牌', 'lv-primary')
        : author.discovered === 'open' ? btn('alt-chat', '去聊聊', 'lv-paperbtn')
        : btn('alt-guess', '我猜是……', 'lv-paperbtn'));
    return `<section class="lv-feed-profile">${face}<div><b>${esc(author.name)}</b>${verified ? '<i class="lv-feed-verified" title="认证">V</i>' : ''}
        ${bio ? `<p>${esc(bio)}</p>` : ''}
        <small>${count} 条帖子${alt && author.history.length ? `　曾用名　${esc(author.history.join('、'))}` : ''}</small></div>
        ${known ? `<p class="lv-feed-known">${icon('persona', 16)}${esc(author.realName)}的小号。${author.discovered === 'open' ? '你们已经说破了。' : 'TA 还不知道你认出来了。'}</p>` : ''}
        ${author.mine ? '<p class="lv-feed-known">这是你的小号。没告诉过的人，都当你是陌生人。</p>' : ''}
        ${actions ? `<div class="lv-feed-profile-acts">${actions}</div>` : ''}</section>`;
}

/** 微博首页顶上的一行：我的大号、我的小号。 */
export function accountsHTML(name, mine, label = '微博') {
    return `<nav class="lv-feed-accounts" aria-label="我的${esc(label)}">${btn('home-main', `${icon('contacts', 16)}<span>${esc(name)}</span>`)}
        ${mine ? btn('home-alt', `${icon('persona', 16)}<span>${esc(mine.handle)}</span>`) : btn('my-alt', `${icon('add', 16)}<span>开个小号</span>`)}</nav>`;
}

export function editMyAlt(ctx, done) {
    const { data, ui } = ctx, mine = data.feed.alts.mine();
    ui.sheet(`<form class="lv-feed-editor"><h2>${mine ? '我的小号' : '开个小号'}</h2>
        <p class="lv-note">小号发的内容所有人都看得见，但没人知道是你。角色也不知道，除非你告诉 TA。</p>
        <label class="lv-field">昵称<input name="handle" maxlength="16" required value="${esc(mine?.handle ?? '')}" placeholder="起个看不出是你的名字"></label>
        <label class="lv-field">简介<input name="bio" maxlength="60" value="${esc(mine?.bio ?? '')}" placeholder="选填"></label>
        <div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button class="lv-primary" type="submit">${mine ? '保存' : '开好了'}</button></div></form>`, {
        ariaLabel: mine ? '我的小号' : '开个小号',
        wire: (sheet, close) => wire(sheet, {}, { submit: async e => {
            const f = new FormData(e.target);
            try { await data.feed.alts.saveMine({ handle: f.get('handle'), bio: f.get('bio') }); close(); done(); }
            catch (error) { showError(ctx, error); }
        } }),
    });
}

const people = data => data.getContacts().filter(c => !c.isBrain && c.kind !== 'group');

export function tellMyAlt(ctx) {
    const { data, ui } = ctx, told = new Set(data.feed.alts.mine()?.told);
    const list = people(data);
    ui.sheet(`<div class="lv-feed-editor"><h2>告诉谁</h2><p class="lv-note">勾上的人知道这个号是你，会当成你来回应；其他人仍不知道。</p>
        <fieldset>${list.map(c => `<label><input type="checkbox" value="${esc(c.id)}" ${told.has(c.id) ? 'checked' : ''}>${esc(shownName(c))}</label>`).join('') || '通讯录里还没有人'}</fieldset>
        <div class="lv-sheetactions">${btn('close', '好了', 'lv-primary')}</div></div>`, {
        ariaLabel: '告诉谁',
        wire: sheet => wire(sheet, {}, { change: async ({ target }) => {
            try { await data.feed.alts.tell(target.value, target.checked); }
            catch (error) { target.checked = !target.checked; showError(ctx, error); }
        } }),
    });
}

export function guessAlt(ctx, postId, { confront }) {
    const { data, ui } = ctx;
    const list = people(data);
    ui.sheet(`<div class="lv-feed-guess"><h2>你猜这是谁</h2><p class="lv-note" role="status">猜错没有影响，对方也不会知道。</p>
        <div class="lv-feed-suspects">${list.map(c => btn('suspect:' + c.id, esc(shownName(c)), 'lv-paperbtn')).join('') || '通讯录里还没有人'}</div></div>`, {
        ariaLabel: '猜这个号是谁',
        wire: (sheet, close) => wire(sheet, {
            suspect: async (id, button) => {
                const name = button.textContent;
                button.disabled = true;
                try {
                    if (!await data.feed.alts.guess(postId, id)) {
                        sheet.querySelector('[role=status]').textContent = `不像${name}。`;
                        return;
                    }
                    sheet.querySelector('.lv-feed-guess').innerHTML = `<h2>是${esc(name)}。</h2>
                        <p>猜对了。TA 还不知道你认出来了。</p>
                        <div class="lv-sheetactions">${btn('quiet', '装不知道', 'lv-paperbtn')}${btn('open:' + id, '去摊牌', 'lv-primary')}</div>`;
                } catch (error) { button.disabled = false; showError(ctx, error); }
            },
            quiet: () => close(),
            open: id => { close(); confront(id, postId); },
        }),
    });
}
