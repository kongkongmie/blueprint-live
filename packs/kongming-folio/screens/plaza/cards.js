import { esc, icon, sticker } from '../../parts.js';
import { fakePhoto } from '../../fake-photo.js';
import { row, stamp } from './view.js';

export const types = new Map([['','全部'],['chat','聊天'],['moment','朋友圈'],['weibo','微博'],['mine','我发的']]);

export const maskedText = t => esc(t ?? '').replaceAll('██','<span class="lv-sc-redacted">██</span>');
function art(id,data) {
    if (typeof id!=='string') return '';
    if (id.startsWith('pack-art/')) return sticker(id.slice(9)).match(/url\('([^']+)'/)?.[1];
    if (!/^(guoshi|tuzibing)\//.test(id)) return '';
    const ref=data?.resolveSticker?.({stickerId:id});
    return ref?.stickerId===id ? ref.src : '';
}
function src(m,local,data) {
    if (m.kind==='sticker') return art(m.sticker,data) || (local && m.src);
    if (local && m.src) return m.src;
    if (m.image) return '';
    if (typeof document==='undefined') return '';
    const template=document.createElement('template');
    template.innerHTML=fakePhoto({desc:m.text});
    const svg=template.content.querySelector('svg');
    svg.setAttribute('width','320');
    svg.setAttribute('height',String(svg.viewBox.baseVal.height));
    return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg));
}
export function hydrate(el,api) {
    for (const img of el.querySelectorAll('img[data-media]')) {
        img.onerror = () => img.remove();
        // 图到了就撤掉底下的占位，透明的图才不会透出字来。
        const arrived = () => img.previousElementSibling?.remove();
        img.onload = arrived;
        if (img.complete && img.naturalWidth) arrived();
        if (img.dataset.media) Promise.resolve().then(()=>img.isConnected && api.image(img.dataset.media)).then(url=>{
            if (url && img.isConnected) img.src=url;
            else img.remove();
        }).catch(()=>img.remove());
    }
}
function image(url,id,avatar=false) {
    return '<span class="'+(avatar?'lv-pz-avatar':'lv-pz-tile')+'">'+(avatar?'<i></i>':'<small>图片暂缺</small>')+
        (url || id ? '<img alt="" referrerpolicy="no-referrer" data-media="'+esc(url?'':id)+'" '+(url?'src="'+esc(url)+'"':'')+'>' : '')+'</span>';
}
export const face = (a,local=false) => image(local && a.src,a.avatar,true);
const comment = c => c.name+(c.reply?' 回复 '+c.reply:'')+'：'+c.text;
function line(m,card,local,data) {
    const person = card.people?.[m.who] || {name:m.speaker,mine:/^我(?: · |$)/.test(m.speaker)};
    const money = ['transfer','redpacket'].includes(m.kind);
    const media = ['sticker','image'].includes(m.kind);
    const title = money ? (m.kind==='transfer'?'转账':'红包')+'  ¥'+(m.amount ?? '')+
        (m.state==='accepted'?' · 已收':m.state==='returned'?' · 已退回':'') :
        new Map([['voice','▶  ııllılı  '+Number(m.seconds || 0)+'″'],['location','位置'],['call','通话'],['link','链接']]).get(m.kind);
    return {person,speaker:person.name || '',avatar:person.src,mine:person.mine,title,money,kind:m.kind,media,
        quote:m.quote ? m.quote.name+'：'+m.quote.text : '',text:media?'':m.text || '',photo:media && src(m,local,data)};
}
export function exportData({post},data) {
    const c=post.card;
    return {post,local:c.messages ? {rows:c.messages.map(m=>line(m,c,true,data))} :
        {avatar:c.author.src,photos:(c.images || []).map(m=>({src:src(m,true),desc:m.text})),
        comments:[...(c.likes?.length?['♡ '+c.likes.join('、')]:[]),...(c.comments || []).map(comment)]}};
}
export function fragment(card,type,local=false,data) {
    if (!card) return '';
    if (card.messages) return card.messages.map(m=>{
        const a=line(m,card,local,data);
        if (m.kind==='note') return '<small>'+maskedText(a.text)+'</small>';
        return '<div class="lv-pz-line'+(a.mine?' lv-pz-self':'')+'"><span class="lv-pz-face">'+face(a.person,local)+'</span><small>'+maskedText(a.speaker)+'</small>'+
            (a.quote?'<small>↳ '+maskedText(a.quote)+'</small>':'')+
            (a.media?'<div class="'+(m.kind==='sticker'?'lv-pz-art':'lv-pz-shot')+'">'+image(a.photo,m.image)+'</div>':
            '<p class="'+(a.money?'lv-pz-money':'')+'">'+(a.title?'<b>'+maskedText(a.title)+'</b><br>':'')+maskedText(a.text)+'</p>')+'</div>';
    }).join('');
    const wb=type==='weibo';
    return '<div class="'+(wb?'lv-pz-weibo':'lv-pz-moment')+'">'+row(face(card.author || {},local)+'<b>'+(wb?'@':'')+maskedText(card.author?.name ?? card.author)+'</b>')+
        '<p>'+maskedText(card.text)+'</p><div class="lv-pz-grid">'+(card.images || []).map(m=>image(src(m,local),m.image)).join('')+'</div>'+
        (card.likes?.length?'<b>♡ '+maskedText(card.likes.join('、'))+'</b>':'')+
        (card.comments || []).map(c=>'<div>'+maskedText(comment(c))+'</div>').join('')+'</div>';
}
export const nameOf = c => c.anonymous || !c.author ? '匿名' : c.author.nickname ?? c.author;
export function cardView(p,compact=false,head='',data) {
    return (head || row('<b>'+esc(nameOf(p))+'</b>')) + (compact && p.adult ? '<div class="lv-pz-cover">'+icon('lock',18)+' 成人向 · 点开查看</div>' :
        (p.note ? '<p>'+maskedText(p.note)+'</p>' : '')+'<div class="lv-pz-fragment'+(compact?' lv-pz-trim':'')+'">'+fragment(p.card,p.type,false,data)+'</div>');
}
export const byline = c => c.role ? c.role+' · 角色 · '+nameOf(c) : nameOf(c);
export const commentView = (c,to,head) => (head || row('<b>'+esc(byline(c))+'</b><small>'+stamp(c.time)+'</small>'))+
    (c.replyTo ? '<small>回复 '+esc(to ? byline(to) : '其他评论')+'</small>' : '')+'<p>'+esc(c.text)+'</p>';
