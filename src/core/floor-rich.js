// 同层富消息：状态变化（领红包、收退转账、撤回、识图转述）只写成补丁，重放时叠到原消息上，已存的消息不改。
//   角色的回执、识图补记  放在该条 reply 的 patches，跟着手机候选走
//   用户的操作            写成本层 `set:` 记录，不算一轮，跟着正文候选与回退走
import { newId } from './uuid.js';
import { describeTranscript, quoteText } from '../memory/message-format.js';
import { settlePayment } from '../memory/rich-message.js';
import { attachModelImages, loadModelImages } from '../media/model-image.js';
import { chatImageSrc } from '../media/sanitize.js';
import { canRetract } from './retractions.js';
import { LiveError } from './errors.js';

const reject = message => new LiveError('rejected', message);
const uuid = () => newId();
const INLINE_IMAGE = /data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]*/gi;
const RECEIPTS = { 领取: '领取了红包', 收款: '收下了转账', 退还: '退回了转账' };

/** 写进聊天存档前的最后一道：任何字段里都不留内嵌图片数据。 */
export function storable(value) {
    if (typeof value === 'string') return value.replace(INLINE_IMAGE, '[图片]');
    if (Array.isArray(value)) return value.map(storable);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, storable(v)]));
    return value;
}

/** 角色的收款 / 退还 / 领取。live 是本轮可见消息的副本，处理过的会就地改状态，同一笔不会认两次。 */
export function settleByReply(live, action, speaker) {
    const hit = settlePayment(live, action);
    if (!hit) return null;
    const { status } = live.findLast(m => m.id === hit.targetId);
    return {
        payload: { kind: 'system_note', text: speaker + RECEIPTS[action], targetId: hit.targetId },
        patch: { id: hit.targetId, set: { status } },
    };
}

/** 本轮输入里的图片：线路能看图就随同一次请求带上，否则走已有的识图助手；开关关着时只发描述。 */
export async function withInputImages({ prompt, rebuild, caption, settings, read, signal, ensureImageRoute, imageRouteReady }) {
    const candidates = prompt.imageCandidates;
    const describe = async active => {
        await Promise.all(candidates.slice(0, settings.maxCount).map(m => caption(m.id, active)));
        active?.throwIfAborted();
        const next = rebuild();
        const captions = next.imageCandidates.filter(m => m.vision?.caption).length;
        return { messages: next.messages, imageStats: { unsupported: candidates.length - captions, captions } };
    };
    if (!await ensureImageRoute()) return describe(signal);
    const loaded = await loadModelImages(candidates, settings, read, signal);
    if (!imageRouteReady()) return describe(signal);
    const room = prompt.meta.hardCapped ? Math.max(0, prompt.meta.budget - prompt.meta.bodyTokens) : Infinity;
    return { ...attachModelImages(prompt, candidates, loaded, room), plainMessages: prompt.messages, onImageRejected: describe };
}

export function createFloorRich({ ctx, session, status, scope, aliasOf, toPhoneMessage, changed, busy, locked }) {
    const { kernel, bus, clock, host, store } = ctx;

    function open(threadId) {
        kernel.guard();
        const blocked = busy();
        if (blocked) throw reject(blocked);
        const st = status();
        if (st.historical) throw reject('正在回看历史楼，手机只读；回到最新楼才能操作');
        const s = st.gated ? scope({ threadId }) : null;
        if (!s) throw reject('当前楼层没有这个会话');
        if (st.readOnly || s.snapshot?.floorIndex !== s.index) throw reject('这楼正文没有写摘要，手机暂时只能看');
        return s;
    }

    function messagesOf(s) {
        return session.read({ through: s.index, limit: 0 }).messages
            .filter(m => aliasOf(s, m.threadId) === s.thread.id).map(m => toPhoneMessage(m, s));
    }

    async function patch(s, msgId, set, events) {
        await locked(async () => {
            const entry = { id: 'set:' + uuid(), patches: [{ id: msgId, set }], ...(events && { events }) };
            const result = await session.commit(s.snapshot, { type: 'event', entry });
            if (result.ok) return;
            if (result.reason === 'backup-failed') throw reject('首次同层备份失败，原记录已保留');
            if (result.reason === 'save-failed') throw reject('保存失败，手机记录保持原样，请稍后再试');
            throw reject('当前聊天、楼层、候选或记录已变化，请刷新后重试');
        });
        changed();
        bus.emit('message:updated', { threadId: s.thread.id, msgId });
    }

    /** 用户领红包、收下或退回转账。 */
    async function settle({ threadId, messageId, action } = {}) {
        const s = open(threadId);
        const message = messagesOf(s).find(m => m.id === messageId);
        const packet = message?.kind === 'redpacket';
        if (!message || message.from === 'me' || !(packet || message.kind === 'transfer')
            || !['accept', 'return'].includes(action)) throw reject('这条消息不能这样操作');
        if (message.status !== 'pending') throw reject(packet ? '这个红包已经领过了' : '这笔转账已经处理过了');
        const next = action === 'return' ? 'returned' : 'accepted';
        await patch(s, messageId, { status: next }, [{
            id: uuid(), threadId: s.thread.id, settle: { targetId: messageId, status: next, by: host.getUserName?.() || '用户' },
        }]);
        if (packet && action === 'accept') bus.emit('feats:did', { act: 'packet' });
        return { ok: true, status: next };
    }

    async function retract(threadId, msgId) {
        const s = open(threadId);
        const message = messagesOf(s).find(m => m.id === msgId);
        const at = clock.now();
        if (!canRetract(message, at)) throw reject('这条消息已无法撤回');
        await patch(s, msgId, {
            kind: 'retracted', retracted: { by: 'me', at, text: describeTranscript(message), seenByPeer: message.seenByPeer === true },
        });
        bus.emit('feats:did', { act: 'retract' });
    }

    /** 角色撤回前的那几秒里用户看到了。 */
    async function seeRetraction(threadId, msgId) {
        const s = open(threadId);
        const message = messagesOf(s).find(m => m.id === msgId);
        if (message?.kind !== 'retracted' || message.from === 'me' || message.retracted.seenByUser) return;
        await patch(s, msgId, { retracted: { ...message.retracted, seenByUser: true } });
    }

    /** 转述一张图；只返回结果，由调用方决定写到哪。命中过的图用本机缓存，不再请求。 */
    async function caption(message, signal, current = () => true) {
        const src = chatImageSrc(message?.src);
        if (!src || message.from !== 'me' || !ctx.vision.enabled()) return null;
        let found = null;
        await ctx.vision.read(src, { signal, current, async save(vision, hash) {
            found = vision;
            if (hash && vision.caption) await store.mutateSettings(settings => { (settings.visionCache ??= {})[hash] = vision; });
            return true;
        } });
        return found;
    }

    async function retryVision(threadId, msgId) {
        const s = open(threadId);
        const message = messagesOf(s).find(m => m.id === msgId);
        if (message?.kind !== 'image' || !message.vision?.failed) return false;
        const vision = await caption(message, undefined, () => session.fresh(s.snapshot));
        if (!vision?.caption) return false;
        const now = open(threadId);
        if (!session.fresh(s.snapshot)) throw reject('当前聊天、楼层、候选或记录已变化，请刷新后重试');
        await patch(now, msgId, { vision });
        return true;
    }

    /** 当前路径上（含仅隐藏的）被引用消息的文字；不在路径上的不返回。 */
    function quotes(threadId, ids) {
        const s = scope({ threadId });
        if (!s) return {};
        const wanted = new Set(ids);
        return Object.fromEntries(messagesOf(s).filter(m => wanted.has(m.id)).map(m => [m.id, quoteText(m)]));
    }

    return { caption, seeRetraction, api: { retract, settlePayment: settle, retryVision, quotes } };
}
