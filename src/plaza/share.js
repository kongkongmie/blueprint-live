// 只从已展示的消息、publicPost 快照重建。源对象、图址、地点和私有元数据均不出此层。
const clean = value => typeof value === 'string' ? value.trim() : '';
function textOf(m) {
    if (m.retracted || m.displayHidden || ['pending','draft','failed'].includes(m.deliveryState)) return '';
    switch (m.kind) {
    case 'text': return clean(m.text);
    case 'voice': return '［语音］' + clean(m.text);
    case 'image': return '［图片］' + (clean(m.desc) || '无画面描述');
    case 'sticker': return '［表情］' + clean(m.sticker);
    case 'transfer': return '［转账］' + (m.amount ? m.amount + ' 元 ' : '') + clean(m.note);
    case 'redpacket': return '［红包］' + (m.amount ? m.amount + ' 元 ' : '') + clean(m.note);
    default: return '';
    }
}
export function shareSource(api, type, id) {
    const contacts = api.getContacts();
    const name = key => contacts.find(c => c.id === key)?.name;
    if (type === 'chat') {
        const c = api.getContact(id);
        if (!c || c.isBrain) throw Error('请选择好友聊天');
        const entries = api.getMessages(id).flatMap(m => {
            const text = textOf(m), mine = m.from === 'me';
            const speaker = mine ? '我' : name(m.from) || (c.kind === 'group' ? clean(m.speaker) : c.name);
            return text && speaker ? [{ mine, speaker, text }] : [];
        });
        if (!entries.length) throw Error('没有可分享的消息');
        return { type, entries };
    }
    const p = api.feed.list(type).find(p => p.id === id && p.app === type);
    if (!p) throw Error('找不到这条动态');
    const mine = p.author.kind === 'me' || !!p.author.mine;
    const author = p.author.kind === 'contact' ? name(p.author.contactId) || p.author.name : p.author.name;
    return { type: type === 'moments' ? 'moment' : 'weibo', mine, author,
        text: [p.text,p.topic].map(clean).filter(Boolean).join(' ') || '［图片］',
        imageDescription: (p.images || []).map(i => clean(i.desc) || '无画面描述').join('、') };
}
export function prepareShare(source, options, storyName, realName) {
    const alias = clean(options.alias) || '我';
    const replace = s => storyName && storyName !== '我' ? s.replaceAll(storyName, () => alias) : s;
    const anonymous = options.anonymous === true;
    const avatar = !anonymous && ['ginkgo','moon','paper'].includes(options.avatar) ? options.avatar : null;
    const { type } = source;
    let card;
    if (type === 'chat') {
        const messages = source.entries.filter((_,i) => options.selected.includes(i)).map(m => ({
            speaker: m.mine ? alias : m.speaker, text: replace(m.text),
        }));
        if (!messages.length || messages.length > 12) throw Error('请选择 1 到 12 条消息');
        card = { messages };
    } else {
        card = { author: source.mine ? alias : source.author, text: replace(source.text), imageDescription: replace(source.imageDescription) };
    }
    const post = { type, card, note: replace(clean(options.note)), anonymous, adult: options.adult === true, avatar };
    const warn = !!realName && realName !== '我' && [post.note,...(card.messages?.flatMap(m => [m.speaker,m.text]) ??
        [card.author,card.text,card.imageDescription])].some(s => s.includes(realName));
    const problem = card.messages?.some(m => m.speaker.length > 40 || m.text.length > 600) ? '发言人最多 40 字，每句最多 600 字'
        : card.author?.length > 40 || card.text?.length > 1600 || card.imageDescription?.length > 400 ? '作者最多 40 字，动态 1600 字，配图描述 400 字'
        : post.note.length > 280 ? '附言最多 280 字' : '';
    return { post, warn, problem };
}
export function sharing(ctx,send) {
    function draft(type,id) {
        const source = shareSource(ctx.api,type,id);
        const storyName = ctx.me().name, real = ctx.api.brain.get().callMe;
        const preview = options => prepareShare(source,options,storyName,real);
        return { entries: source.entries, preview, publish(options, confirmed = false) {
            const { post, warn, problem } = preview(options);
            if (problem) throw Error(problem);
            if (warn && !confirmed) throw Error('请确认是否公开本名');
            return send('/posts',post);
        } };
    }
    return draft;
}
