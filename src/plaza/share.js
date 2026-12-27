import { safeImageSrc } from '../media/sanitize.js';
import { masker, SELF, OTHER } from '../share/mask.js';

const clean = v => typeof v === 'string' ? v.trim() : '';
function textOf(m) {
    if (m.retracted || m.displayHidden || ['pending','draft','failed'].includes(m.deliveryState)) return '';
    switch (m.kind) {
    case 'text': return clean(m.text);
    case 'voice': return '［语音］' + clean(m.text);
    case 'image': return '［图片］' + (clean(m.desc) || clean(m.image?.alt) || '无画面描述');
    case 'sticker': return '［表情］' + clean(m.resolvedSticker?.name || m.sticker?.name || m.sticker);
    case 'transfer': case 'redpacket':
        return (m.kind === 'transfer' ? '［转账］' : '［红包］') + (Number(m.amount) ? Number(m.amount) + ' 元 ' : '') + clean(m.note);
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
    const self = [storyName,profile?.name,api.tavernIdentity?.().name,realName];
    const others = contacts.flatMap(c => [c.name,c.remark,...(c.aliases ?? [])]);
    const person = (mine,key,name,c = contacts.find(c => key && c.id === key)) => {
        (mine ? self : others).push(name);
        return { mine, name: mine ? name || storyName || profile?.name || SELF : c?.name || name || OTHER,
            avatar: safeImageSrc(mine ? profile?.avatar : c && (api.getContactAvatar?.(key) || c.avatar)) };
    };
    if (type === 'chat') {
        const c = api.getContact(id);
        if (!c) throw Error('找不到这段聊天');
        if (c.isBrain) others.push(c.name,c.remark,...(c.aliases ?? []));
        const speakers = new Map();
        const entries = api.getMessages(id).flatMap(m => {
            const text = textOf(m), mine = m.from === 'me';
            if (!text) return [];
            if (mine && m.speaker) self.push(m.speaker);
            const who = person(mine,m.from,mine ? storyName : clean(m.speaker) || (c.kind !== 'group' ? c.name : ''),
                !mine && c.isBrain ? c : undefined);
            if (!mine && c.kind === 'group') {
                const key = m.from || who.name;
                if (!speakers.has(key)) speakers.set(key,speakers.size + 1);
                const n = speakers.get(key);
                who.label = n === 1 ? OTHER : OTHER + ' ' + n;
            }
            return [{ id:m.id, who, text, photo:m.kind === 'image' ? photoOf(api,m.image?.src || m.src,m.desc)
                : m.kind === 'sticker' ? safeImageSrc(m.resolvedSticker?.src || m.sticker?.src) : '' }];
        });
        if (!entries.length) throw Error('没有可分享的消息');
        return { type,entries,self,others,realName };
    }
    const p = api.feed.list(type).find(p => p.id === id && p.app === type);
    if (!p) throw Error('找不到这条动态');
    const author = a => person(a.kind === 'me' || !!a.mine,a.contactId,a.name);
    return { type:type === 'moments' ? 'moment' : 'weibo', self,others,realName,who:author(p.author),
        text:[p.text,p.topic].map(clean).filter(Boolean).join(' '),
        photos:(p.images ?? []).map(i => ({ src:photoOf(api,i.src,i.desc), desc:clean(i.desc) || '无画面描述' })),
        comments:(p.comments ?? []).filter(c => c.author).map(c => ({
            who:author(c.author),reply:clean(c.replyName),text:clean(c.text),
        })) };
}

export function prepareShare(source,options) {
    const { type,self,others,realName } = source;
    const mask = masker(self,others,options);
    const hidden = who => (who.mine ? options.maskMe : options.maskThem) !== false;
    const name = who => hidden(who) ? (who.mine ? SELF : who.label || OTHER) : mask(who.name);
    const face = who => hidden(who) ? '' : who.avatar;
    const anonymous = options.anonymous === true;
    const avatar = !anonymous && ['ginkgo','moon','paper'].includes(options.avatar) ? options.avatar : null;
    const local = {};
    let card;
    if (type === 'chat') {
        const chosen = new Set(options.selected);
        if (!chosen.size || chosen.size > 12) throw Error('请选择 1 到 12 条消息');
        const rows = source.entries.filter((_,i) => chosen.has(i)).map(({who,text,photo}) => ({
            speaker:name(who), text:mask(text), mine:who.mine, avatar:face(who), photo,
        }));
        local.rows = rows;
        if (local.rows.length !== chosen.size) throw Error('消息不存在');
        card = { messages:local.rows.map(({speaker,text,mine}) => ({speaker:mine && speaker !== SELF ? SELF+' · '+speaker : speaker,text})) };
    } else {
        local.photos = options.images === false ? [] : source.photos.map(p => ({src:p.src,desc:mask(p.desc)}));
        local.avatar = face(source.who);
        local.comments = options.comments ? source.comments.map(c =>
            name(c.who) + (c.reply ? ' 回复 ' + mask(c.reply) : '') + '：' + mask(c.text)) : [];
        card = { author:name(source.who),text:mask(source.text) || '［图片］' };
        if (local.photos.length) card.imageDescription = local.photos.map(p => p.desc).join('、');
    }
    const post = { type,card,note:mask(clean(options.note)),anonymous,adult:options.adult === true,avatar };
    const warn = !!realName && realName !== SELF && [post.note,...(card.messages?.flatMap(m => [m.speaker,m.text]) ??
        [card.author,card.text,card.imageDescription || ''])].some(s => s.includes(realName));
    const problem = card.messages?.some(m => m.speaker.length > 40 || m.text.length > 600) ? '发言人最多 40 字，每句最多 600 字'
        : card.author?.length > 40 || card.text?.length > 1600 || card.imageDescription?.length > 400 ? '作者最多 40 字，动态 1600 字，配图描述 400 字'
        : post.note.length > 280 ? '附言最多 280 字' : '';
    return { post,local,warn,problem };
}

export function sharing(ctx,send) {
    return (type,id) => {
        const source = shareSource(ctx.api,type,id,ctx.me().name,ctx.api.brain.get().callMe);
        const preview = options => prepareShare(source,options);
        const labels = (options,indices) => {
            const mask = masker(source.self,source.others,options);
            return indices.map(i => {
                const {who,text} = source.entries[i];
                const hidden = (who.mine ? options.maskMe : options.maskThem) !== false;
                return {speaker:hidden ? (who.mine ? SELF : who.label || OTHER) : mask(who.name),text:mask(text)};
            });
        };
        return { labels, entries:source.entries?.map(({id}) => ({id})), images:source.photos?.length,
            comments:source.comments?.length, preview, publish(options,confirmed = false) {
                const { post,warn,problem } = preview(options);
                if (problem) throw Error(problem);
                if (warn && !confirmed) throw Error('请确认是否公开本名');
                return send('/posts',post);
            } };
    };
}
