import { confirmMeetDelete } from '../chat/meet-records.js';
import { chooseSky, skyInfo } from '../meet-sky.js';
import { prose, userTurns } from './meet-view.js';

export const errors = {
    STALE_REPLY: '上一段变了，请重新打开', SWIPE_BOUNDARY: '已经到头了',
    STOPPED: '已停止', HOST_BUSY: '酒馆正忙，稍后再试', WRITER_BUSY: '另一个标签页正在写',
    OWNER_UNKNOWN: '暂时没存上，连上酒馆后点恢复', SAVE_OWNER: '酒馆账号换过了，请切回原来的账号',
    SUBAPI_UNCONFIGURED: '还没接模型，先去设置里接上', CARD_MISSING: '角色卡没建成，再试一次',
    RECOVERY_REQUIRED: '上次写到一半中断了', CHAT_CHANGED: '聊天已切换，请先恢复',
    SAVE_FAILED: '没能保存，请稍后再试', TIMEOUT: '等得太久了，请重试', UNKNOWN_OUTCOME: '连接中断，请核对上一段',
    EMPTY_REPLY: '没收到回复', LOCK_UNAVAILABLE: '这个页面无法安全写入', HOST_ONLY: '请回酒馆主页操作',
    STALE_SESSION: '线下模式已结束', NO_GENERATION: '这一段已经写完', CONTACT_MISSING: '找不到这位联系人',
    CHAT_MISSING: '酒馆里那份聊天找不到了', CHAT_EXISTS: '酒馆里已有同名聊天，请重新打开',
    UPSTREAM_ERROR: '模型没能完整回复，请再试一次', EMPTY_TEXT: '请先写下要发送的内容',
    MEET_MISSING: '找不到这段线下记录', INVALID_ACTION: '暂时不能这样操作，请重新打开',
};

export function meetError(err, fallback, local) {
    const code = err?.code;
    if (code && local && Object.hasOwn(local, code)) return local[code];
    if (code && Object.hasOwn(errors, code)) return errors[code];
    if (code && typeof err.message === 'string' && /\p{Script=Han}/u.test(err.message)) return err.message.trim();
    return fallback;
}

export function createMeetSession(context, paint) {
    const { data, ui, api, id, lifeId, card, s, initial, drafts, key, back, stage, wx, win } = context;

    function restore(status) {
        if (s.sessionId && s.sessionId !== status.sessionId) Object.assign(s, initial);
        Object.assign(s, { place: status.place || '',
            sessionId: status.sessionId, visitOpening: status.visit && !status.segments.length, chatKey: status.chatKey, sky: chooseSky({ manual: status.sky || s.sky }),
            way: status.kind === 'stage' ? 'stage' : 'novel', segments: status.segments, recovery: status.phase === 'recovery' });
        if (status.text && !s[s.way]) s[s.way] = status.text;
    }
    const localErrors = data.capabilities?.localTools && {
        HOST_BUSY: '还有一段正在写，请稍候', SUBAPI_UNCONFIGURED: '请先在手札接好对话线路', HOST_ONLY: '请回人生列表再试',
    };
    const fail = (err, opening = false) => {
        s.error = meetError(err, opening ? '没能打开线下模式，请再试一次' : '没能写完，请再试一次', localErrors);
    };
    async function init() {
        if (card) {
            const record = await api.readMeet({ lifeId, sessionId: card.id });
            if (!record.segments?.length) throw Error();
            const at = new Date(card.createdAt);
            const segments = record.segments.map(x => ({ ...x }));
            if (!card.capsule.excerpt && !segments.some(x => x.capsule)) segments.at(-1).capsule = card.capsule.text;
            Object.assign(s, { sessionId: card.id, segments, place: record.place || '', sky: chooseSky({ manual: record.sky }),
                way: record.kind === 'stage' ? 'stage' : 'novel',
                date: at.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' }),
                time: at.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) });
        } else {
            if (s.busy) { paint('end'); return; }
            const status = await api.status();
            if (context.gone) return;
            if (status.sessionId) {
                if (status.lifeId !== lifeId || status.contactId !== id) { back(); ui.toast('请先回到上次的线下模式'); return; }
                restore(status);
                if (context.gone) return;
            } else if (s.sessionId) { drafts.delete(key); back(); return; }
        }
        paint('start');
    }

    async function run(action, confirmed = false) {
        if (action === 'discard' && !confirmed) {
            return confirmMeetDelete(context.ctx, { together: () => run(action, true) });
        }
        const sessionId = s.sessionId;
        s.busy = true;
        s.error = '';
        const sending = action === 'send';
        s.leaving = action === 'leave';
        s.rewrite = action === 'add';
        s.writing = sending || s.rewrite;
        const text = stage() ? s.stage : s.novel.trim();
        const last = s.segments.at(-1);
        s.pending = s.rewrite ? (last.stage ? userTurns(last.stage.user, context.mine) : prose(last.userText, true))
            : !text.trim() ? '' : stage() ? userTurns([{ text }], context.mine) : prose(text, true);
        context.target = context.shown = '';
        paint(s.writing ? 'end' : '');
        try {
            if (action === 'enter') {
                const entered = await api.enter({ lifeId, contactId: id, kind: s.way, cardChoice: s.way === 'novel' ? s.cardChoice : undefined, sky: s.sky, weather: skyInfo(s.sky)?.[1] || wx?.current?.text || "", length: s.length });
                Object.assign(s, { sessionId: entered.sessionId, chatKey: entered.chatKey });
            } else if (action === 'leave' || action === 'collect' || action === 'discard') {
                if (action === 'leave') {
                    const result = await api.leave({ sessionId });
                    if (!result.capsule && s.segments.length) ui.toast('没有摘要，未生成画卡');
                } else {
                    const result = await api.recover({ action });
                    if (result?.warning) ui.toast(result.warning);
                }
                drafts.delete(key);
                if (!context.gone) back();
                return;
            } else if (action === 'rollback') {
                const recovered = await api.recover({ action });
                if (!recovered?.sessionId) { drafts.delete(key); if (!context.gone) back(); return; }
                restore(recovered);
            } else if (sending) {
                const result = stage() ? await api.sendStage({ sessionId, text }) : await api.send({ sessionId, text });
                s.segments.push(result);
                if (!s.visitOpening) {
                    s[s.way] = '';
                }
                s.visitOpening = false;
            } else {
                const change = last.stage ? api.changeStage : api.change;
                s.segments[s.segments.length - 1] = await change({ sessionId, action });
            }
        } catch (err) {
            fail(err, action === 'enter');
            if (err?.recoveryRequired || ['CHAT_CHANGED', 'RECOVERY_REQUIRED'].includes(err?.code)) {
                const status = await api.status();
                if (status.sessionId) restore(status);
            }
        } finally {
            win.cancelAnimationFrame(context.frame);
            context.frame = null;
            s.busy = s.writing = s.leaving = false;
            s.pending = s.partial = '';
            s.repaint?.(action === 'enter' ? 'start' : 'follow');
        }
    }
    if (!card) {
        context.ctx.on('lifeMeet:committed', event => {
            if (event.sessionId === s.sessionId && s.visitOpening && !s.busy) void init().catch(fail);
        });
    }
    return { init, run, fail };
}
