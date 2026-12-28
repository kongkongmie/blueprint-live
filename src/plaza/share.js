import {isBuiltinPackId,splitStickerId} from '../stickers/library.js';
import { safeImageSrc } from '../media/sanitize.js';
import { masker, SELF, OTHER } from '../share/mask.js';

const clean = v => typeof v === 'string' ? v.trim() : '';
function textOf(m) {
    if (m.retracted || m.displayHidden || ['pending','draft','failed'].includes(m.deliveryState)) return '';
    switch (m.kind) {
    case 'text': case 'voice': return clean(m.text);
    case 'image': return clean(m.desc) || clean(m.image?.alt) || '无画面描述';
    case 'sticker': return m.words ? '[表情] ' + clean(m.sticker) : clean(m.resolvedSticker?.name || m.sticker?.name || m.sticker);
    case 'transfer': case 'redpacket': return clean(m.note);
    case 'location': return [m.place,m.desc].map(clean).filter(Boolean).join('｜') || '位置';
    case 'link': return clean(m.title) || '链接';
    case 'call': return clean(m.text) || '通话';
    case 'note': return clean(m.text);
    default: return '';
    }
}
// 与聊天气泡和动态共用原始画面描述，只读已经画好的图。
function photoOf(api,src,desc) {
    return safeImageSrc(src) || (desc ? safeImageSrc(api.draw?.of?.(desc)?.src) : '');
}

// 仅在本地草稿持有图址和姓名词典。
export function shareSource(api,type,id,storyName,realName) {
    const contacts = api.getContacts();
    const profile = api.getUserProfile?.();
    const net = profile?.netName;
    const self = [storyName,net,profile?.name,api.tavernIdentity?.().name,realName];
    const others = contacts.flatMap(c => [c.name,c.remark,...(c.aliases ?? [])]);
    const person = (mine,key,name,c = contacts.find(c => key && c.id === key)) => {
        (mine ? self : others).push(name);
        return { mine, name: mine ? name || storyName || profile?.name || SELF : c?.name || name || OTHER,
            avatar: safeImageSrc(mine ? profile?.avatar : c && (api.getContactAvatar?.(key) || c.avatar)) };
    };
    if (type === 'chat') {
        const c = api.getContact(id);
        if (!c) throw Error('找不到这段聊天');
        const mineName = c.kind === 'group' && net || storyName; // 群里显示网名，私聊照旧
        if (c.isBrain) others.push(c.name,c.remark,...(c.aliases ?? []));
        const speakers = new Map();
        const messages = api.getMessages(id), byId = new Map(messages.map(m=>[m.id,m]));
        const entries = messages.flatMap(m => {
            const text = textOf(m), mine = m.from === 'me';
            if (!text && (m.retracted || m.displayHidden || ['pending','draft','failed'].includes(m.deliveryState) || !['transfer','redpacket'].includes(m.kind))) return [];
            if (mine && m.speaker) self.push(m.speaker);
            const who = person(mine,m.from,mine ? mineName : clean(m.speaker) || (c.kind !== 'group' ? c.name : ''),
                !mine && c.isBrain ? c : undefined);
            if (!mine && c.kind === 'group') {
                const key = m.from || who.name;
                if (!speakers.has(key)) speakers.set(key,speakers.size + 1);
                const n = speakers.get(key);
                who.label = n === 1 ? OTHER : OTHER + ' ' + n;
            }
            const words = m.kind === 'sticker' && m.words; // 没有图的表情，在卡片里写成一句话
            const stickerId = m.stickerId || m.resolvedSticker?.stickerId;
            const sticker = isBuiltinPackId(splitStickerId(stickerId)?.packId) ? stickerId : null;
            const quoted = byId.get(m.quoteId), quotedText = quoted && textOf(quoted);
            const quote = quotedText ? {mine:quoted.from==='me',name:quoted.from==='me' ? mineName : clean(quoted.speaker) || c.name,text:quotedText} : m.quote;
            return [{ id:m.id, key:m.from || who.name, who, text, sticker, kind:words ? 'text' : m.kind==='system_note' ? 'note' : m.kind,
                quote, seconds:m.seconds, amount:m.amount, state:m.state ?? m.status, photo:m.kind === 'image' ? photoOf(api,m.image?.src || m.src,m.desc)
                : m.kind === 'sticker' ? safeImageSrc(m.resolvedSticker?.src || m.sticker?.src) : '' }];
        });
        if (!entries.length) throw Error('没有可分享的消息');
        return { type,title:c.name,entries,self,others,realName };
    }
    const app = type==='moment' ? 'moments' : type;
    const p = api.feed.list(app).find(p => p.id === id && p.app === app);
    if (!p) throw Error('找不到这条动态');
    const author = a => person(a.kind === 'me' || !!a.mine,a.contactId,a.name);
    return { type:app === 'moments' ? 'moment' : 'weibo', self,others,realName,who:author(p.author),
        text:[p.text,p.topic].map(clean).filter(Boolean).join(' '),
        photos:(p.images ?? []).map(i => ({ src:photoOf(api,i.src,i.desc), desc:clean(i.desc) || '无画面描述' })),
        likes:(p.likes ?? []).map(clean).filter(Boolean),
        comments:(p.comments ?? []).filter(c => c.author && clean(c.text)).map(c => ({
            who:author(c.author),reply:clean(c.replyName),text:clean(c.text),
        })) };
}


const masking = options => ({...options,maskMe:options.maskMe===true,maskThem:options.maskThem===true});
const hidden = (who,options) => who.mine ? options.maskMe===true : options.maskThem===true;
const displayName = (who,options,mask) => hidden(who,options) ? (who.mine ? SELF : who.label || OTHER) : mask(who.name);
const picture = src => ({image:null,...(src && {src})});

export function prepareShare(source,options = {}) {
    const {type,self,others,realName} = source;
    const mask = masker(self,others,masking(options));
    const name = who => displayName(who,options,mask);
    const person = who => {
        const avatar = hidden(who,options) ? '' : who.avatar;
        return {name:name(who),avatar:null,...(avatar && {src:avatar})};
    };
    let card, problem = '';
    if (type==='chat') {
        const selected = new Set(options.selected);
        if (!selected.size || selected.size>12) throw Error('请选择 1 到 12 条消息');
        const entries = source.entries.filter((_,i)=>selected.has(i));
        if (entries.length!==selected.size) throw Error('消息不存在');
        const people = [], keys = new Map();
        const messages = entries.map(entry => {
            const {who,text,photo,kind,sticker,quote,seconds,amount,state,key} = entry;
            if (!keys.has(key)) {
                keys.set(key,people.length);
                people.push({...person(who),mine:who.mine});
            }
            const result = {who:keys.get(key),kind,text:mask(text)};
            if (quote && typeof quote==='object') result.quote = {name:displayName(quote,options,mask),text:mask(clean(quote.text))};
            if (kind==='image') Object.assign(result,picture(options.images===false ? '' : photo));
            if (kind==='sticker') Object.assign(result,picture(sticker ? '' : photo),sticker ? {sticker} : {});
            if (kind==='voice' && Number.isFinite(seconds)) result.seconds = seconds;
            if (kind==='transfer' || kind==='redpacket') Object.assign(result,{amount:String(amount ?? ''),state:clean(state)});
            return result;
        });
        card = {title:options.maskThem===true ? OTHER : mask(source.title || '聊天'),people,messages};
        if (people.length>8) problem = '一张分享卡最多显示八个人';
        else if (people.some(p=>p.name.length>40) || messages.some(m=>m.text.length>600 ||
            m.quote?.name.length>40 || m.quote?.text.length>600)) problem = '发言人最多 40 字，每句最多 600 字';
    } else {
        card = {author:person(source.who),text:mask(source.text),
            images:options.images===false ? [] : source.photos.slice(0,9).map(p=>({...picture(p.src),text:mask(p.desc)})),
            likes:source.likes.slice(0,40).map(mask),
            comments:options.comments===false ? [] : source.comments.slice(0,20).map(c=>({
                name:name(c.who),reply:mask(c.reply),text:mask(c.text),
            })),
        };
        if (card.author.name.length>40 || card.text.length>1600 || card.images.some(i=>i.text.length>400) ||
            card.likes.some(n=>n.length>40) || card.comments.some(c=>c.name.length>40 || c.reply.length>40 || c.text.length>800))
            problem = '动态或评论太长，请调整后再分享';
    }
    const post = {type,card,note:mask(clean(options.note)),anonymous:options.anonymous===true,adult:options.adult===true};
    const hasName = value => typeof value==='string' ? value.includes(realName) :
        value && typeof value==='object' && Object.entries(value).some(([key,item])=>key!=='src' && hasName(item));
    if (post.note.length>280) problem = '附言最多 280 字';
    return {post,warn:!!realName && realName!==SELF && (hasName(card) || hasName(post.note)),problem};
}

export function sharing(ctx,send,upload,guard) {
    return (type,id) => {
        const source = shareSource(ctx.api,type,id,ctx.me().name,ctx.api.brain.get().callMe);
        const preview = options => prepareShare(source,options);
        const uploads = new Map();
        const labels = (options,indices) => {
            const mask = masker(source.self,source.others,masking(options));
            return indices.map(i => {
                const {who,text} = source.entries[i];
                return {speaker:displayName(who,options,mask),text:mask(text)};
            });
        };
        const sendWithImages = async (post,onProgress) => {
            const session = guard?.();
            const check = () => {
                if (session && guard().token!==session.token) throw Error('广场账号已变更，请重新打开');
            };
            const {card} = post;
            const faces = card.people ?? [card.author];
            const artwork = card.messages ?? card.images;
            const groups = new Map();
            for (const [items,avatar] of [[faces,true],[artwork,false]]) {
                for (const item of items) {
                    if (!item.src) continue;
                    const key = JSON.stringify([item.src,avatar]);
                    if (!groups.has(key)) groups.set(key,{src:item.src,avatar,items:[]});
                    groups.get(key).items.push(item);
                }
            }
            let done = 0;
            onProgress?.(done,groups.size);
            for (const group of groups.values()) {
                check();
                let id;
                try { id = await upload(group.src,group.avatar,uploads); }
                catch (error) {
                    // 头像来自读不到的外站时照样发，界面用姓名首字顶上；画面缺了就不发。
                    if (group.avatar && error.unreadable) id = null;
                    else throw Error('第 '+(done+1)+' 张图片上传失败，帖子未发送。'+error.message);
                }
                for (const item of group.items) {
                    item[group.avatar ? 'avatar' : 'image'] = id;
                    delete item.src;
                }
                done++;
                onProgress?.(done,groups.size);
            }
            check();
            return send('/posts',post);
        };
        return {labels,entries:source.entries?.map(({id})=>({id})) ?? [],
            images:source.photos?.length ?? source.entries.filter(e=>e.kind==='image').length,
            comments:source.comments?.length ?? 0,preview,publish(options,confirmed = false,onProgress) {
                guard?.();
                const {post,warn,problem} = preview(options);
                if (problem) throw Error(problem);
                if (warn && !confirmed) throw Error('请确认是否公开本名');
                return sendWithImages(post,onProgress);
            }};
    };
}
