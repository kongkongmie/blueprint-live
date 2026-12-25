// 正文手机消息里的 [语音 8″]、[转账 520]、[图片]… → 手机里的语音条、转账卡、图片卡。
// 写法跟着预设「手机信息」词条和正则 21 走；认不出、填不全的一律当普通文字，不丢内容。
import { richPayload } from './rich-message.js';

const MEDIA = /^[[【［]\s*(语音通话|视频通话|未接来电|未接视频|来电|去电|图片|照片|截图|语音|视频|转账|红包|表情包|表情|位置|文件|链接|通话|撤回)\s*[:：]?\s*([^\]】］]*)[\]】］]\s*([\s\S]*)$/;
const MISSED = /未接|拒接|已拒绝|取消|无人接听|忙线/;
const join = (...parts) => parts.filter(Boolean).join(' ');

/** 「8″」「8秒」「1′20″」「1分20秒」→ 秒数；写不清就留空，按字数估。 */
function secondsOf(raw) {
    const m = /^(?:(\d+)\s*[′'’分:：]\s*)?(\d+)?\s*(?:[″"”秒sS]|'')?$/.exec(raw);
    return m && (m[1] || m[2]) ? Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) : '';
}

function payloadOf(kind, arg, note, who) {
    if (kind === '撤回') return { kind: 'system_note', text: `${who}撤回了一条消息` };
    if (kind === '语音') return richPayload({ kind: 'voice', seconds: secondsOf(arg), text: note });
    if (kind === '转账') return richPayload({ kind: 'transfer', amount: arg, note: note || '转账' });
    if (kind === '红包') {
        // 预设写 [红包 备注]；偶尔也会写成金额
        const amount = /^[¥￥]?\s*\d[\d,.]*\s*元?$/.test(arg) ? arg : '';
        return richPayload({ kind: 'redpacket', amount, note: join(amount ? '' : arg, note) || '恭喜发财' });
    }
    if (/^表情/.test(kind)) return join(arg, note) ? { kind: 'sticker', sticker: join(arg, note) } : null;
    if (kind === '位置') {
        const [place, ...rest] = join(arg, note).split(/\s*[·•｜|，,]\s*/);
        return richPayload({ kind: 'location', place, desc: rest.join('，') });
    }
    if (kind === '链接' || kind === '文件') return richPayload({ kind: 'link', title: arg || note, desc: arg ? note : '' });
    if (/通话|来电|去电|未接/.test(kind)) {
        if (MISSED.test(kind + arg + note)) return { kind: 'call', missed: true };
        return { kind: 'call', duration: [arg, note].filter(Boolean).join(' · ') || '已接通' };
    }
    return richPayload({ kind: 'image', desc: (kind === '视频' ? '视频：' : '') + (join(arg, note) || kind) });
}

/** 一条正文手机消息的内容。who = 界面上怎么称呼发的人。 */
export function storyPayload(text, who) {
    const m = MEDIA.exec(String(text ?? '').trim());
    if (m) {
        try {
            const payload = payloadOf(m[1], m[2].trim(), m[3].trim(), who);
            if (payload) return payload;
        } catch { /* 金额、内容不合规：按原文字留着 */ }
    }
    return { kind: 'text', text };
}

/** 旧版正文导入只保存文字；保留已记录的处理状态。 */
export function importedStoryCard(message, who = '对方') {
    if (message?.kind !== 'text' || !message.storyImportRef) return message;
    const card = storyPayload(message.text, who);
    if (card.kind === 'text') return message;
    const { text, ...rest } = message;
    const explicit = ['accepted', 'returned'].includes(message.status) ? message.status : null;
    const original = String(text);
    const marked = /未|待|没有|等待/.test(original) ? null : /已退回|已退还/.test(original) ? 'returned' : /已领取|已领|已收款|已收下/.test(original) ? 'accepted' : null;
    return { ...rest, ...card, ...((explicit || marked) && { status: explicit || marked }) };
}

/** 系统提示说钱收了 / 退了：同一会话里前面最近一笔没处理的跟着改。 */
export function settleByNotice(messages, text) {
    const packet = /红包/.test(text) && /领取|领了|拆开|已被?领|退回|退还/.test(text);
    const back = /退回|退还/.test(text);
    if (/未|没有?|待|等待/.test(text) || !(packet || back || /收款|收下|收了|已收/.test(text))) return;
    const hit = messages.findLast(m => m.kind === (packet ? 'redpacket' : 'transfer') && m.status === 'pending');
    if (hit) hit.status = back ? 'returned' : 'accepted';
}
