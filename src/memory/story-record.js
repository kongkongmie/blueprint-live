// P3「记入剧情」与「纪事进喵喵大总结」的纯逻辑（无副作用）。
//
// 喵喵大总结 2.x 没有从外部写入记忆的接口（INTEGRATION.md：There is no API to write the memory from outside），
// 它只总结聊天里的楼层，并在「生成 → 保存 → 读回确认 → 注入检查」全部成功后才把旧楼层 /hide 掉。
// 所以：
//   1. 记入剧情 = 把纪事写成正文里的一条旁白楼层（extra.blueprintLive 带纪事 id），正文模型和大总结都看得到；
//      关掉 Live 之后它仍在聊天里，「七点在哪碰头」照样答得上。
//   2. 成功才标记 = 观察这条楼层被大总结隐藏（is_system 变 true）后，才把纪事置 summarizedInMega.done。
//      生成失败 / 保存失败时喵喵不隐藏，纪事就保持未收录；重试总结时同一楼层只有一份，不会重复收录。
//   3. 楼层被删 = 清掉纪事上的 storyRecord，可以重新记入；已收录（done）的不回退。
import { selectVisibleContext } from '../core/visibility.js';

export const RECORD_KIND = 'chronicle_record';
export const RECORD_MAX = 8;

const plain = s => String(s ?? '').replace(/\{\{|\}\}/g, '').replace(/[<>]/g, m => (m === '<' ? '＜' : '＞')).replace(/\s+/g, ' ').trim();

/** 当前正文里还能记入的纪事：走 story 可见性（跨卡 / 纯手机 / 平行勾选规则一处管），且没记过、没被大总结收录。 */
export function recordableChronicles(state, { chatId, presentContactIds } = {}) {
    if (!state || chatId == null) return [];
    const vis = selectVisibleContext(state, { kind: 'story', mode: state.worldMode, presentContactIds, currentChatId: chatId });
    return vis.chronicles.filter(c => !c.storyRecord && !c.summarizedInMega?.done);
}

/** 旁白楼层正文：写明谁知道，第三人不知情。 */
export function buildRecordText(chronicles, { contacts = {}, userName = '' } = {}) {
    const who = [...new Set(chronicles.flatMap(c => c.knowerIds ?? []))].map(id => plain(contacts[id]?.remark || contacts[id]?.name)).filter(Boolean);
    const me = plain(userName) || '我';
    const head = who.length ? `【手机纪事 · 只有${who.join('、')}和${me}知道，旁人不知情】` : `【手机纪事 · ${me}手机里记下的事】`;
    const lines = chronicles.map(c => `- ${c.storyTime ? `${plain(c.storyTime)}：` : ''}${plain(c.text)}`);
    return [head, ...lines].join('\n');
}

export function buildRecordMessage({ text, chronicleIds, msgIds, name = '手机纪事', sendDate = '', now = 0 }) {
    return {
        name, is_user: false, is_system: false, send_date: sendDate, mes: text,
        extra: { type: 'narrator', isSmallSys: true, api: 'manual', model: 'blueprint-live', gen_id: now, blueprintLive: { kind: RECORD_KIND, chronicleIds: [...chronicleIds], ...(msgIds?.length && { msgIds: [...msgIds] }), recordedAt: now } },
    };
}

/** 这条手机消息是不是已经写进正文了。删掉那条旁白就能重新记。 */
export const messageRecorded = (chat, msgId) => (chat ?? []).some(m => m?.extra?.blueprintLive?.kind === RECORD_KIND && m.extra.blueprintLive.msgIds?.includes(msgId));

/** 扫正文里的记入楼层：chronicleId → { floor, hidden, sendDate }。 */
export function scanRecordedFloors(chat = []) {
    const out = new Map();
    (chat ?? []).forEach((m, floor) => {
        const tag = m?.extra?.blueprintLive;
        if (tag?.kind !== RECORD_KIND || !Array.isArray(tag.chronicleIds)) return;
        for (const id of tag.chronicleIds) out.set(id, { floor, hidden: m.is_system === true, sendDate: String(m.send_date ?? ''), recordedAt: tag.recordedAt ?? 0 });
    });
    return out;
}

/**
 * 对账：只处理记在当前聊天里的纪事。返回要做的变更（纯数据，由调用方经写队列落盘）。
 * - 楼层已被隐藏 → summarized（大总结保存成功的唯一可信信号）
 * - 楼层不见了（删楼 / 回溯）且尚未收录 → cleared（可以重新记入）
 */
export function reconcileRecords(chronicles = [], scan, { chatId, now = 0 } = {}) {
    const summarized = [];
    const cleared = [];
    for (const c of chronicles) {
        if (!c.storyRecord || c.storyRecord.chatId !== chatId) continue;
        const hit = scan.get(c.id);
        if (!hit) {
            if (!c.summarizedInMega?.done) cleared.push(c.id);
            continue;
        }
        if (hit.hidden && !c.summarizedInMega?.done) summarized.push({ id: c.id, savedAt: now, batchId: `meow-hide:${chatId}:${hit.sendDate || hit.floor}` });
    }
    return { summarized, cleared };
}
