// P3 正文正则 21「手机消息」隔离导入的纯逻辑（无副作用，不碰存档 / 宿主 / 时钟）。
//
// 只读蓝图预设的三条正则约定（预设 V1.7.0.6，只读核对）：
//   正则 20 捡手机   <jianshouji>…</jianshouji>        —— 里面的内容一律不扫（100% 隔离）
//   正则 21 手机消息 【名称@时间：内容】 / 【群名·发言人@时间：内容】，行尾可跟 <hc>段评</hc>
//   正则 23 弹幕     【弹幕…】                          —— 留在正文，一律忽略
// 正则 21 自己的前提也照抄：楼层里要有 <meow_FM（或 meow-fm-ghost），且不在 ``` / ~~~ 围栏代码块里。
import { hashText } from './context-reader.js';

// 整块剔除：捡手机 + 思考 / 预写 + 论坛 + 盘面（disco）。未闭合的一律剔到文末（和预设 28 号正则的口径一致）。
const STRIP_TAGS = ['jianshouji', 'Preprint', 'thinking', 'think', 'ECoT', 'forum', 'rumor_forum', 'disco'];
const FENCE = /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g;
const GATE = /<meow_FM|meow-fm-ghost/i;
// 【名[·发言人]@时间：内容】。名字里不能有 【 】 @ ｜；行尾 <hc>…</hc> 先摘掉再匹配。
const LINE = /^[ \t\u3000]*【([^【】@｜\n]{1,40})@([^\n]*)】[ \t\u3000]*$/;
const HC_TAIL = /(?:[ \t\u3000]*<hc>[^\n]*?<\/hc>)+[ \t\u3000]*$/i;
const TIME_SPLIT = /^(.*?\d{1,2}[:：]\d{2}(?::\d{2})?)\s*[：:]\s*([\s\S]*)$/;
const ANY_SPLIT = /^([^：:]*)[：:]\s*([\s\S]*)$/;
const SYSTEM_NAMES = new Set(['系统', '系统提示', '系统通知']);
const ME_NAMES = new Set(['我', '<user>', '{{user}}', '＜user＞']);

/** 剔掉不该扫的块，返回只剩「正史正文」的文本。 */
export function stripIsolated(mes) {
    let t = String(mes ?? '');
    for (const tag of STRIP_TAGS) {
        t = t.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?(?:<\\/${tag}\\s*>|$)`, 'gi'), '\n');
    }
    return t.replace(FENCE, '\n');
}

const baseName = s => String(s).split(/[（(]/)[0].trim();

/**
 * 解析一整楼：返回 [{ lineIndex, who, group, sender, mine, system, time, text }]。
 * lineIndex = 本楼里第几条手机消息（从 0 数；弹幕不占号），同一段文本永远得到同一个号。
 * userNames：<user> 的显示名 / 别名（发言人等于它们之一就算我方发出）。
 */
export function parseStoryMessages(mes, { userNames = [] } = {}) {
    const clean = stripIsolated(mes);
    if (!GATE.test(clean)) return [];
    const mineNames = new Set([...ME_NAMES, ...userNames.map(s => String(s ?? '').trim()).filter(Boolean)]);
    const out = [];
    for (const raw of clean.split(/\r?\n/)) {
        if (!raw.includes('【')) continue;
        const line = raw.replace(HC_TAIL, '');
        const m = LINE.exec(line);
        if (!m) continue;
        const who = m[1].trim();
        if (who.startsWith('弹幕')) continue;
        const rest = m[2];
        const r = TIME_SPLIT.exec(rest) ?? ANY_SPLIT.exec(rest);
        const time = r ? r[1].trim() : '';
        const text = (r ? r[2] : rest).replace(/<hc>[\s\S]*?<\/hc>/gi, '').trim();
        const dot = who.indexOf('·');
        const group = dot > 0 ? who.slice(0, dot).trim() : '';
        const sender = dot > 0 ? who.slice(dot + 1).trim() : who;
        const base = baseName(sender);
        const system = SYSTEM_NAMES.has(base);
        const mine = !system && (mineNames.has(sender) || mineNames.has(base) || /[（(]我[）)]/.test(sender));
        if (!text && !system) continue;
        out.push({ lineIndex: out.length, who, group, sender: mine ? '我' : base, mine, system, time, text });
    }
    return out;
}

/** 去重指纹：{floor, sendDate, swipeId, lineIndex}。 */
export const importKey = ref => `${ref.floor}|${ref.sendDate}|${ref.swipeId}|${ref.lineIndex}`;

/**
 * 给每条消息找「对话的另一方」peer：对方发的 = 发言人自己；我方发的（行里没写收信人）= 同一楼里最近的对方发言人，
 * 先看前面再看后面；整楼没有对方就是 null（归不了会话，不导入）。群聊消息整体走群聊待确认。
 */
function assignPeers(items) {
    const talk = it => !it.system && !it.group;
    items.forEach((it, i) => {
        if (it.group) { it.peer = it.group; return; }
        if (!it.mine && !it.system) { it.peer = it.sender; return; }
        const other = j => items[j].floor === it.floor && !items[j].mine && talk(items[j]);
        let peer = null;
        for (let j = i - 1; j >= 0 && !peer; j--) if (other(j)) peer = items[j].sender;
        for (let j = i + 1; j < items.length && !peer; j++) if (other(j)) peer = items[j].sender;
        it.peer = peer;
    });
}

/**
 * 扫整个正文：每个 AI 楼（不含用户楼和 Live 自己写的旁白楼）当前 swipe 里的正则 21 消息。
 * 返回 [{ floor, sendDate, swipeId, lineIndex, peer, ...parsed }]，归不了会话的我方消息已剔除；
 * 系统公告（拍一拍、收款提示）只在 withSystem 时带上，归到同楼最近的会话。
 */
export function scanChat(chat = [], { userNames = [], withSystem = false } = {}) {
    const out = [];
    (chat ?? []).forEach((m, floor) => {
        if (!m || m.is_user || m.extra?.blueprintLive) return;
        const mes = m.mes;
        if (typeof mes !== 'string' || !mes.includes('【') || !mes.includes('@')) return;
        const ref = { floor, sendDate: String(m.send_date ?? ''), swipeId: Number(m.swipe_id ?? 0) };
        for (const p of parseStoryMessages(mes, { userNames })) if (!p.system || withSystem) out.push({ ...ref, ...p });
    });
    assignPeers(out);
    return out.filter(it => it.peer);
}

/** 通讯录匹配：按 name 或 remark，且必须是当前聊天看得见的联系人（isVisible 由接线层传入，复用 homeChat 规则）。 */
export function matchContact(contacts, name, isVisible) {
    const n = String(name ?? '').trim();
    if (!n) return null;
    const list = Object.values(contacts ?? {}).filter(c => isVisible(c));
    return list.find(c => c.name === n) ?? list.find(c => c.remark && c.remark === n) ?? null;
}

/** 「HH:mm」或截短的原时间文本：displayTime 用。 */
export function displayTimeOf(time) {
    const m = /(\d{1,2})[:：](\d{2})/.exec(time ?? '');
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : String(time ?? '').slice(0, 12);
}

export const pendingIdOf = ({ floor, sendDate, swipeId, peer, group }) => `psi-${hashText(`${group ? 'g' : 'd'}|${peer}|${floor}|${sendDate}|${swipeId}`, 120)}`;

const refOf = it => ({ floor: it.floor, sendDate: it.sendDate, swipeId: it.swipeId, lineIndex: it.lineIndex });

/**
 * 把扫描结果分流（纯计算，不落盘）。
 * existing.imported：本聊天已导入的消息 [{ threadId, msgId, ref, text }]；existing.pending：现有 pendingStoryImports。
 * 返回：
 *   add      [{ item, contact }]   要并入已有会话的新消息
 *   update   [{ threadId, msgId, text, ref? }]   文字被编辑过 / 只是楼号上移（ref=新指纹）→ 就地改，不重发
 *   remove   [{ threadId, msgId }]  旧版本（重 roll / 换 swipe / 删楼）作废
 *   pending  重算后的待确认导入（用户已忽略的保留；群聊标 groupPending）
 */
export function planImport({ scan, contacts, isVisible, existing, resolveContact }) {
    const imported = existing?.imported ?? [];
    const byKey = new Map(imported.map(e => [importKey(e.ref), e]));
    const used = new Set();
    const add = [];
    const update = [];
    const buckets = new Map();

    for (const item of scan) {
        const contact = resolveContact ? resolveContact(item) : item.group ? null : matchContact(contacts, item.peer, isVisible);
        if (!contact) {
            const id = pendingIdOf(item);
            const b = buckets.get(id) ?? {
                id, senderName: item.group ? (scan.find(x => x.group === item.group && x.floor === item.floor && !x.mine)?.sender ?? item.group) : item.peer,
                ...(item.group ? { groupName: item.group, groupPending: true } : {}),
                floor: item.floor, sendDate: item.sendDate, swipeId: item.swipeId, messages: [], status: 'pending',
            };
            b.messages.push({ lineIndex: item.lineIndex, displayTime: displayTimeOf(item.time), rawText: item.text, time: item.time, mine: item.mine, ...(item.group ? { speaker: item.sender } : {}) });
            buckets.set(id, b);
            continue;
        }
        const key = importKey(item);
        const hit = byKey.get(key);
        if (hit && hit.threadId === contact.id) {
            used.add(key);
            if (hit.text !== item.text) update.push({ threadId: hit.threadId, msgId: hit.msgId, text: item.text });
        } else add.push({ item, contact });
    }

    const stale = imported.filter(e => !used.has(importKey(e.ref)));
    const remove = [];
    const fresh = [...add];
    for (const e of stale) {
        // 只是前面删了楼、楼号上移：同会话 + 同 sendDate / swipe / 行号 / 文字，就地改指纹，不重复堆叠也不丢顺序
        const i = fresh.findIndex(a => a.contact.id === e.threadId && a.item.sendDate === e.ref.sendDate && a.item.swipeId === e.ref.swipeId
            && a.item.lineIndex === e.ref.lineIndex && a.item.text === e.text);
        if (i >= 0) { update.push({ threadId: e.threadId, msgId: e.msgId, text: e.text, ref: refOf(fresh[i].item) }); fresh.splice(i, 1); }
        else remove.push({ threadId: e.threadId, msgId: e.msgId });
    }

    const prev = new Map((existing?.pending ?? []).map(p => [p.id, p]));
    const pending = [];
    for (const [id, b] of buckets) {
        const old = prev.get(id);
        pending.push(old?.status === 'ignored' ? old : b);
    }
    return { add: fresh, update, remove, pending };
}
