import { knownMessage } from '../core/bond/state.js';
// 消息 → 纯文本（统一出口）：提示词、软小结、日程 / 改写的「最近聊天」都用它，不再各自手写 kind 判断。
// 新消息 kind（表情 / 分享卡 / 图片）都在这里给出模型能读懂的文字回退。

import { stripThinking } from './output-protocol.js';
import { mailPlain, mailSentence } from './mail-format.js';
import { safeHttpUrl } from '../media/sanitize.js';

export function paymentStatus(msg) {
    if (msg.kind === 'redpacket') return msg.status === 'accepted' ? '已领' : msg.status === 'returned' ? '已退回' : '未领';
    return msg.status === 'accepted' ? '已收款' : msg.status === 'returned' ? '已退还' : '待收款';
}

// 给模型看的聊天记录，写法和让它输出的一样，免得它照着另一种格式学。列表用下面的短摘要。
export function describeTranscript(msg) {
    if (msg?.linkCard && msg.kind === 'text') return msg.text; // 撤回后重新编辑要拿回原话
    switch (msg?.kind) {
        case 'avatar': return '（换了头像' + (msg.faceName ? '，用了「' + msg.faceName + '」' : '') + '）';
        case 'transfer':
        case 'redpacket': {
            const packet = msg.kind === 'redpacket';
            const state = msg.from === 'me' && msg.status === 'pending'
                ? (packet ? '待你领取' : '待你收款') : paymentStatus(msg);
            return `${packet ? '红包' : '转账'}${msg.amount ? ' ' + msg.amount : ''}：${msg.note}（${state}）`;
        }
        case 'image':
            if (msg.desc || msg.src) return '图片：' + (msg.desc || '') + (msg.from === 'me' && msg.vision?.caption ? `（画面转述：${msg.vision.caption}）` : '');
            break;
        case 'voice': return `语音 ${msg.seconds}秒：${msg.text}`;
        case 'sticker': return `${msg.words && msg.from === 'me' ? '发了一张' : ''}表情：${msg.sticker ?? ''}`;
        case 'call': return msg.missed ? msg.from === 'me' ? `打了电话，${msg.declined ? '没人接' : '没等接通就挂了'}` : '未接来电'
            : `通话 ${msg.duration}` + (msg.summary || msg.lines?.length ? `（${msg.endedBy === 'ta' ? '对方先挂；' : ''}聊了：${msg.summary || msg.lines.filter(l => l.who !== 'env').slice(-3).map(l => l.text).join(' / ')}）` : '');
        case 'mail': return mailSentence(msg);
        case 'stay': return msg.text;
        case 'poke': return msg.suffix ? `拍一拍（拍了拍${msg.from === 'me' ? `「${msg.target}」` : '<user>'}${msg.suffix}）` : msg.target ? `拍一拍（${msg.target}）` : '拍一拍';
        case 'location': return '位置：' + [msg.place, msg.desc].filter(Boolean).join('｜');
        case 'link': {
            const url = safeHttpUrl(msg.url);
            return '链接：' + msg.title + (msg.desc || url ? '｜' + (msg.desc || '') : '') + (url ? '｜' + url : '');
        }
        case 'share': {
            const s = msg.share ?? {};
            const full = msg.from === 'me' && s.origin === 'fiction';
            const body = full ? msg.body || s.page?.body || s.preview?.summary : String(s.preview?.summary ?? '').slice(0, 60);
            return `分享 ${s.appLabel || (s.origin === 'web' ? '网页' : '内容')}：${s.preview?.title ?? ''}`
                + (body ? '\n' + body.split('\n').map(line => '> ' + line).join('\n') : '');
        }
    }
    return describeMessagePlain(msg);
}

// 发来的网址读成了卡片：标题人人看得到；正文节选只给正在回信的 TA，免得小结和近况被整篇网页占满。
function linkLine(msg, full) {
    const { site, title, said, desc, text, failed } = msg.linkCard;
    const head = title ? `（发来${site}的链接「${title}」${failed ? '，网页打不开，只看得到标题' : ''}）` : `（发来${site}的链接，网页打不开，看不到内容）`;
    const own = msg.kind === 'link' ? msg.desc : said;
    const page = !full ? [] : [desc && `简介：${desc}`, text && `网页节选：\n${text}`].filter(Boolean).join('\n').split('\n').filter(Boolean);
    return head + (own || '') + page.map(row => '\n> ' + row).join('') + (!full && desc ? `（${desc.slice(0, 60)}）` : '');
}

export function describeMessagePlain(msg) {
    if (!msg) return '';
    if (msg.linkCard && msg.kind !== 'retracted') return `[链接] ${msg.linkCard.title || msg.linkCard.site}${msg.linkCard.said ? ' ' + msg.linkCard.said : ''}`;
    switch (msg.kind) {
        case 'avatar': return '换了头像';
        case 'sticker': return msg.words ? '[表情] ' + msg.sticker : `[表情:${msg.sticker ?? ''}]`;
        case 'share': {
            const s = msg.share ?? {};
            const what = s.origin === 'web' ? `${s.appLabel || '网页'}链接` : (s.appLabel || '内容');
            return `[分享了${what}：${s.preview?.title ?? ''}${s.preview?.summary ? `——${String(s.preview.summary).slice(0, 60)}` : ''}]`;
        }
        case 'retracted': return '撤回了一条消息';
        case 'transfer': return `[转账 ¥${msg.amount}]`;
        case 'redpacket': return '[红包]';
        case 'voice': return `[语音 ${msg.seconds}″]`;
        case 'location': return '[位置] ' + msg.place;
        case 'link': return '[链接] ' + msg.title;
        case 'call': return msg.missed ? msg.from === 'me' ? '[电话未接通]' : '[未接来电]' : `[通话 ${msg.duration}]`;
        case 'mail': return mailPlain(msg);
        case 'stay': return `[一起待着 ${msg.duration}]`;
        case 'poke': return msg.suffix ? `[拍了拍${msg.from === 'me' ? `「${msg.target}」` : '你'}${msg.suffix}]` : msg.target ? `[拍一拍 ${msg.target}]` : '[拍一拍]';
        case 'image': if (msg.desc) return '[图片] ' + msg.desc;
            if (msg.src) return '[图片]';
            return `[图片：${msg.image?.alt || msg.image?.prompt || msg.text || ''}]`;
        case 'system_note': return `（系统：${msg.text ?? ''}）`;
        default: return String(msg.text ?? '');
    }
}

// 引用只保存目标 ID，读取时现算，撤回前留下的引用不会绕过撤回规则。
export function canQuote(msg) {
    return !!msg && msg.deliveryState === 'sent' && !['retracted', 'sep', 'system_note'].includes(msg.kind);
}

export function quoteText(msg) {
    return canQuote(msg) || msg?.kind === 'retracted'
        ? describeMessagePlain(msg).replace(/\s+/g, ' ').trim().slice(0, 100)
        : '';
}

export function matchQuote(messages, keyword) {
    return messages.findLast(msg => canQuote(msg) && (describeTranscript(msg).includes(keyword) || msg.linkCard?.title?.includes(keyword)))?.id;
}

// TA 自己发过的图只留个大概：整段描述原样递回去，模型会照着再写一张差不多的。
const PHOTO_BRIEF = 40;
function photoBrief(desc) {
    const text = String(desc ?? '').replace(/\s+/g, ' ').trim();
    if (Array.from(text).length <= PHOTO_BRIEF) return text;
    const head = Array.from(text).slice(0, PHOTO_BRIEF).join('');
    return /^(.{8,})[，。；、,.;]/.exec(head)?.[1] ?? head;
}

export function messageLine(msg, name, me = '用户', { reply = false, lookup, included } = {}) {
    const speaker = msg?.from === 'me' ? me : name;
    if (msg?.kind === 'retracted') {
        const { text, seenByPeer, seenByUser } = msg.retracted ?? {};
        if (reply && msg.from !== 'me' && text) {
            return `${speaker}：（撤回了：「${text}」；${me}${seenByUser ? '看到了' : '没看到'}）`;
        }
        const seen = msg.from === 'me' ? seenByPeer : seenByUser;
        const detail = seen && text ? (reply ? `，你在撤回前已看到：「${text}」` : `：「${text}」`) : '';
        return `${speaker}：（撤回了一条消息${detail}）`;
    }
    const d = msg?.linkCard ? linkLine(msg, reply)
        : describeTranscript(reply && msg?.kind === 'image' && msg.from !== 'me' && msg.desc ? { ...msg, desc: photoBrief(msg.desc) } : msg);
    if (msg?.kind === 'system_note') return d;
    if (msg?.from === 'me' && d) included?.add(msg.id);
    const target = msg?.quoteId ? lookup?.get(msg.quoteId) : null;
    const quote = quoteText(target);
    if (quote && target.from === 'me' && target.kind !== 'retracted' && quote === describeTranscript(target)) included?.add(target.id);
    const card = msg?.kind === 'text' && msg.feedPost ? `（发来${msg.feedPost.label}「${msg.feedPost.text}」）` : '';
    return `${speaker}${msg?.byUser ? `（这条是${me}拿 TA 的手机发的，不是 TA 本人）` : ''}${quote ? `（引用「${quote}」）` : ''}：${card}${d}`;
}

export function recentPhoneMessages(thread, limit = 8, { summaries = [], excludeDiary = false } = {}) {
    const messages = (thread?.hotMessages ?? []).filter(knownMessage);
    const after = summaries.map(summary => {
        const end = summary.range?.toMsgId;
        const index = end ? messages.findLastIndex(message => message.id === end) : -1;
        const archived = end && thread?.archiveShards?.findLast(shard => shard.lastMsgId === end);
        const at = archived?.toTs || summary.createdAt || summary.at || 0;
        return { index, at };
    });
    return messages.filter((message, index) => !message.draft && !message.capsule && message.kind !== 'retracted'
        && !['pending', 'queued', 'failed'].includes(message.deliveryState)
        && !(excludeDiary && message.mail?.type?.startsWith('diary'))
        && (['delivered_busy', 'delivered_asleep'].includes(message.deliveryState)
            || after.every(cut => cut.index >= 0 ? index > cut.index : !cut.at || !Number.isFinite(message.createdAt) || message.createdAt > cut.at))).slice(-limit);
}

export function offlinePhoneLine(message, charName, userName) {
    const text = stripThinking(message.text || (message.kind === 'mail' ? describeTranscript(message) : ''));
    return text ? (message.from === 'me' ? userName : message.speaker || charName) + '：' + text : '';
}
