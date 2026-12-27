import { esc, icon } from '../../parts.js';
import { row, stamp } from './view.js';

export const types = new Map([['','全部'],['chat','聊天'],['moment','朋友圈'],['weibo','微博'],['mine','我发的']]);
const badges = new Map([['ginkgo','leaf'],['moon','moon'],['paper','book']]);
export const maskedText = text => esc(text).replaceAll('██','<span class="lv-sc-redacted">██</span>');
export function fragment(card, type) {
    if (!card) return '';
    if (card.messages) return card.messages.map(({ speaker, text }) =>
        `<div class="lv-pz-line${speaker === '我' || speaker.startsWith('我 · ') ? ' lv-pz-self' : ''}"><span class="lv-pz-face"><i></i></span><small>${esc(speaker.replace(/^我 · /,""))}</small><p>${maskedText(text)}</p></div>`).join('');
    return `<div class="${type === 'weibo' ? 'lv-pz-weibo' : 'lv-pz-moment'}"><b>${type === 'weibo' ? '@' : ''}${esc(card.author)}</b><p>${maskedText(card.text)}</p>${card.imageDescription ? `<div class="lv-pz-photo">${icon('image',18)}${maskedText(card.imageDescription)}</div>` : ''}</div>`;
}
export function cardView(p, compact = false) {
    const avatar = !p.anonymous && badges.get(p.avatar);
    const head = row(`${avatar ? `<span class="lv-pz-avatar">${icon(avatar,18)}</span>` : ''}<b>${esc(p.anonymous ? '匿名' : p.author)}</b><small>${p.time ? stamp(p.time) : '预览'}</small><strong>${types.get(p.type) ?? ''}</strong>`);
    const content = compact && p.adult ? `<div class="lv-pz-cover">${icon('lock',18)} 成人向 · 点开查看</div>` :
        `${p.note ? `<p>${maskedText(p.note)}</p>` : ''}<div class="lv-pz-fragment${compact ? ' lv-pz-trim' : ''}">${fragment(p.card,p.type)}</div>`;
    return head + content;
}
export const byline = c => c.kind === 'character' ? `${c.role} · 角色${!c.anonymous && c.author ? ' · ' + c.author : ''}` : c.author;
/** 评论的文字部分；按钮由调用方给。服务器来的字一律转义。 */
export const commentView = (c, to) => row('<b>' + esc(byline(c)) + '</b><small>' + stamp(c.time) + '</small>') +
    (c.replyTo ? '<small>回复 ' + esc(to ? byline(to) : '其他评论') + '</small>' : '') + '<p>' + esc(c.text) + '</p>';
