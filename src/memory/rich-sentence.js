// 富消息 → 一句人能读懂的话，供正文侧的 phone 摘要与手机原文使用（接在说话人后面）。普通文字返回 ''。
import { safeHttpUrl } from '../media/sanitize.js';

const PAYMENT = {
    transfer: { pending: '还没收', accepted: '已收下', returned: '已退回' },
    redpacket: { pending: '还没被领取', accepted: '已被领取', returned: '已退回' },
};
const clip = value => {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    return text.length > 200 ? `${text.slice(0, 199)}…` : text;
};
const detail = value => (clip(value) ? `：${clip(value)}` : '');

export function richSentence(msg, userName) {
    const mine = msg?.from === 'me';
    // 私聊能认出是谁就写真名；群聊里指不明确，沿用「对方 / 用户」。
    const solo = !['group', 'public'].includes(msg?.visibility);
    const user = userName && userName !== '用户' ? clip(userName) : '';
    const other = !solo ? '' : mine ? clip(msg.threadName || msg.storyIdentity) : user;
    if (msg?.linkCard && msg.kind !== 'retracted') {
        const { site, title, desc, said } = msg.linkCard;
        return `发了${clip(site)}的链接${title ? `「${clip(title)}」` : ''}${detail(msg.kind === 'link' ? msg.desc || desc : desc)}${said ? `，并说：“${clip(said)}”` : ''}`;
    }
    switch (msg?.kind) {
        case 'avatar': return '换了头像';
        case 'sticker': return `发了表情「${clip(msg.sticker)}」`;
        case 'image': {
            const seen = msg.from === 'me' ? msg.vision?.caption : '';
            return '发了一张图片' + detail([msg.desc || msg.image?.alt || msg.image?.prompt, seen].filter(Boolean).join('；画面是'));
        }
        case 'voice': return `发来语音：“${clip(msg.text)}”`;
        case 'transfer':
        case 'redpacket': {
            const packet = msg.kind === 'redpacket';
            const state = PAYMENT[msg.kind][msg.status] ?? PAYMENT[msg.kind].pending;
            const who = packet ? '' : other || '对方';
            return `${packet ? '发了红包' : '转账'}${msg.amount ? ` ${msg.amount} 元` : ''}${msg.note ? `「${clip(msg.note)}」` : ''}（${who}${state}）`;
        }
        case 'location': return `发了位置：${[msg.place, msg.desc].map(clip).filter(Boolean).join('，')}`;
        case 'link': return `发了链接「${clip(msg.title)}」${detail([msg.desc, safeHttpUrl(msg.url)].filter(Boolean).join(' '))}`;
        case 'share': {
            const s = msg.share ?? {};
            return `分享了${clip(s.appLabel || '内容')}「${clip(s.preview?.title)}」${detail(s.page?.body || s.preview?.summary)}`;
        }
        case 'call': return msg.missed ? '打来电话，没有接通' : `通了电话，时长 ${clip(msg.duration)}`;
        case 'poke': return `拍了拍${mine ? other || clip(msg.target) || '对方' : other || '用户'}${clip(msg.suffix)}`;
        default: return '';
    }
}

/** 本楼里用户对更早楼层红包、转账的处理；同楼的状态已写在那条消息里。 */
export function settlementNotes(replay, index) {
    return (replay.events ?? []).filter(e => e.settle && e.floorIndex === index).flatMap(({ settle }) => {
        const target = replay.messages.find(m => m.id === settle.targetId);
        if (!target || target.floorIndex >= index) return [];
        const act = settle.status === 'returned' ? '退回了' : target.kind === 'redpacket' ? '领取了' : '收下了';
        const what = target.kind === 'redpacket' ? '红包' : '转账';
        const from = target.speaker ?? '对方';
        return [[target.visibility === 'group' ? '群聊' : '私聊', target.threadName, `${settle.by}${act}${from}的${what}「${clip(target.note)}」`]
            .filter(Boolean).join('｜')];
    });
}
