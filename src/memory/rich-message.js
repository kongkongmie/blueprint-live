import { realPlaceName } from '../core/message-location.js';
// 收发共用字段校验，只保留白名单数据。图片只能来自本机的聊天上传目录。
import { safeHttpUrl, chatImageSrc } from '../media/sanitize.js';
import { buildFictionShare } from './share-protocol.js';
import { wordSticker } from '../stickers/words.js';

const clean = value => String(value ?? '').trim();
const required = (value, label) => {
    const text = clean(value);
    if (!text) throw new Error('请填写' + label);
    return text;
};

function money(raw) {
    const match = /^[¥￥]?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*元?$/.exec(clean(raw).normalize('NFKC'));
    const amount = match && Number(match[1].replaceAll(',', '') + '.' + (match[2] || '0'));
    if (!amount || !Number.isSafeInteger(Math.round(amount * 100))) throw new Error('请输入正数金额，最多两位小数');
    return amount;
}

/** 用户自己发出去的：红包也必须写金额。模型漏写金额时照收，不丢消息。 */
export function userRichPayload(p, allowLocalData) {
    if (p.kind === 'redpacket') required(p.amount, '金额');
    return richPayload(p, allowLocalData);
}

export const avatarChoice = body => ({ kind: 'avatarChoice', choice: clean(body) });

export function richPayload(p, allowLocalData = false) {
    const kind = p.kind;
    const desc = clean(p.desc);
    switch (kind) {
        case 'sticker': return p.words ? wordSticker(p.sticker) ?? required('', '一句描述') : null; // 有图的由表情包认
        case 'image': {
            const src = chatImageSrc(p.src, allowLocalData);
            return src ? { kind, desc, src } : { kind, desc: required(desc, '画面描述') };
        }
        case 'voice': {
            const text = required(p.text, '语音内容');
            const raw = clean(p.seconds).normalize('NFKC');
            const seconds = raw ? Number(raw) : Math.ceil(Array.from(text).length / 4);
            if ((raw && !/^\d+$/.test(raw)) || !Number.isSafeInteger(seconds) || seconds < 1) throw new Error('秒数应为正整数');
            return { kind, seconds, text };
        }
        case 'transfer':
        case 'redpacket':
            return { kind, ...(kind === 'transfer' || clean(p.amount) ? { amount: money(p.amount) } : {}),
                note: required(p.note, '备注'), status: 'pending' };
        case 'location':
            if (p.source === 'real') return { kind, place: required(realPlaceName(p.place), '区名或街道（请勿输入坐标或门牌号）') };
            return { kind, place: required(p.place, '地点名'), ...(desc && { desc }) };
        case 'link': {
            const url = safeHttpUrl(p.url);
            if (clean(p.url) && !url) throw new Error('链接只支持有效的 HTTP 或 HTTPS 地址');
            const title = required(clean(p.title) || (url && new URL(url).hostname), '标题或网址');
            return { kind, title, ...(desc && { desc }), ...(url && { url }) };
        }
        case 'share':
            // 保留原文供聊天记录回放，避免外卖清单和话题被结构化后只剩摘要。
            return { kind, body: required(p.body, '正文'), share: buildFictionShare(required(p.app, '应用名'), required(p.title, '标题'), clean(p.body).split(/\r?\n/)) };
        case 'poke': return { kind, ...(clean(p.target) && { target: clean(p.target).slice(0, 40) }) };
        default: return null;
    }
}

// 只有对应类型最近的待处理卡片能被操作。由调用方与提示行原子写入。
export function settlePayment(messages, action) {
    const kind = action === '领取' ? 'redpacket' : 'transfer';
    const target = messages.findLast(m => m.kind === kind && m.from === 'me' && m.status === 'pending' && !['failed', 'pending'].includes(m.deliveryState));
    if (!target) return null;
    target.status = action === '退还' ? 'returned' : 'accepted';
    return { kind: 'system_note', text: 'TA 已' + action, targetId: target.id };
}

