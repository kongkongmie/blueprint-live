import { newId } from '../uuid.js';
import { createFloorSession } from '../floor-session.js';
import { LiveError } from '../errors.js';
import { readFloor } from '../../storage/floor-replay.js';

export const reject = message => new LiveError('rejected', message);
export const uuid = () => newId();

export function createFloorContext(ctx) {
    const { host, kernel, bus, getSettings, subApi, getBaseState, clock, stickers, offsetMinutes, store } = ctx;
    const session = createFloorSession({ host, isEnabled: () => kernel.isEnabled(), scripted: true });
    const state = {
        pending: undefined,
        sending: new Set(), // 正等回复的草稿编号：整轮写完才从存档清掉，这期间算已发出
        largePromptConfirmation: undefined,
        focus: null, // 回看的历史楼 { index, row, latestRow }；null = 跟随最新楼
        lastLock: null, // 上一次锁住的原因代号，给诊断看
        enteredChat: null, // 明确点过楼层入口后，即使没有摘要也要留在同层只读视图
        gen: null, // 正文生成中，暂存源候选以及本次新写的草稿
        deferred: [], // 生成中按下发送的会话，等本层落定再发
        draftFlush: Promise.resolve(),
        viewEpoch: 0,
        bufferedDrafts: new Set(), // 流式生成时不触发酒馆整档保存
    };
    const changed = () => bus.emit('floor:changed', { chatId: host.getChatId() });

    // 后台结果要等手机上正在进行的回复写完，免得把它的快照顶掉。
    const waiters = [];
    function release() { for (const resolve of waiters.splice(0)) resolve(); }
    async function whenFree() {
        while (state.pending) await new Promise(resolve => waiters.push(resolve));
    }
    const busy = () => (state.gen ? '正文正在生成，请等本层落定后再操作手机' : state.pending ? '本楼手机正在处理上一项操作' : null);
    async function locked(task) {
        const controller = new AbortController();
        state.pending = controller;
        // 本层的旁支写入不该让等着用户确认的首轮发送失效。
        const ticket = state.largePromptConfirmation;
        const holds = () => ticket.row.mes === ticket.mes && (readFloor(ticket.row)?.version ?? 0) === ticket.version;
        const held = !!ticket && holds();
        try { return await task(); } finally {
            if (held && ticket === state.largePromptConfirmation) {
                Object.assign(ticket, { mes: ticket.row.mes, version: readFloor(ticket.row)?.version ?? 0 });
            }
            if (state.pending === controller) state.pending = null;
            release();
        }
    }

    return { ctx, host, kernel, bus, getSettings, subApi, getBaseState, clock, stickers, offsetMinutes, store,
        session, state, changed, release, whenFree, busy, locked };
}
